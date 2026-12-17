"""FastAPI app for the DressIt vision service.

Run: ``uv run uvicorn app.main:app --port 8001``. Endpoints are synchronous
(``def``) so FastAPI runs them in its threadpool; model access is serialised
per model inside the backend and the number of concurrent analyses is bounded
by ``VISION_MAX_CONCURRENCY`` (memory guard). Images are processed in memory
only: nothing is written to disk or sent to third parties.
"""

from __future__ import annotations

import atexit
import dataclasses
import io
import json
import logging
import os
import threading
from contextlib import asynccontextmanager
from typing import AsyncIterator

import numpy as np
from fastapi import FastAPI, File, Form, Request, UploadFile
from fastapi.responses import JSONResponse
from PIL import Image

from .config import VERSION, get_settings
from .imaging import ImageDecodeError, decode_image, encode_png_base64
from .memory import container_memory
from .models import get_backend
from .ocr import group_lines
from .pipeline.analyze import analyze_image
from .pipeline.catalog_check import check_catalog_photo
from .pipeline.compare import compare_cutouts
from .pipeline.masks import clean_mask, decontaminate_cutout, make_cutout
from .pipeline.refine_points import segment_with_points
from .pipeline.classify import get_heads
from .pipeline.search import embed_text_queries, embed_whole_image
from .posthog_logs import flush_posthog_logs, posthog_log, setup_posthog_logs
from .schemas import (
    AnalyzeResponse,
    EmbedResponse,
    EmbedTextRequest,
    EmbedTextResponse,
    ErrorResponse,
    HealthResponse,
    OcrResponse,
)

log = logging.getLogger("vision")
logging.basicConfig(level=os.environ.get("VISION_LOG_LEVEL", "INFO"))


class ApiError(Exception):
    def __init__(self, status: int, code: str, message: str) -> None:
        super().__init__(message)
        self.status, self.code, self.message = status, code, message


@asynccontextmanager
async def lifespan(_: FastAPI) -> AsyncIterator[None]:
    settings = get_settings()
    backend = get_backend()
    preload = os.environ.get("VISION_PRELOAD", "none").lower()
    if backend.name == "torch" and preload in {"embedding", "all"}:

        def _warm() -> None:
            backend.warmup(all_models=preload == "all")  # type: ignore[attr-defined]
            get_heads(backend, settings)  # text prototypes of every zero-shot head

        threading.Thread(target=_warm, daemon=True).start()
    log.info(
        "vision %s backend=%s device=%s", VERSION, settings.backend, backend.device
    )
    posthog_log.info(
        "vision service started",
        extra={"version": VERSION, "backend": settings.backend, "device": str(backend.device)},
    )
    yield
    posthog_log.info("vision service shutting down")
    flush_posthog_logs()

    # Flush queued PostHog events before shutdown; analytics must never block or fail it.
    if posthog_client is not None:
        try:
            posthog_client.flush()
        except Exception:
            pass


# One PostHog client per process, built at app build time (middleware cannot be added once the app
# starts) and only when a token is configured: reach it as ``app.state.posthog`` or ``posthog_client``.
# posthog is imported here so the service still boots (and tests run) without it installed/configured.
posthog_client = None
_posthog_token = (get_settings().posthog_project_token or "").strip()
if _posthog_token:
    from posthog import Posthog
    from posthog.integrations.asgi import PosthogASGIMiddleware

    posthog_client = Posthog(
        _posthog_token,
        host=get_settings().posthog_host,
        enable_exception_autocapture=True,
    )
    atexit.register(posthog_client.shutdown)
elif os.environ.get("NODE_ENV", "development") != "production":
    log.warning(
        "POSTHOG_PROJECT_TOKEN variable required by PostHog is missing or un-configured, "
        "this causes events to be silently missed. This error stops appearing once "
        "POSTHOG_PROJECT_TOKEN is configured"
    )

setup_posthog_logs()  # exports only the dedicated ``vision.posthog`` logger; no-op without a token

app = FastAPI(
    title="DressIt Vision",
    version=VERSION,
    description="Recorte, atributos, colores, embeddings y OCR de prendas. Las imágenes se procesan en memoria y no se guardan.",
    lifespan=lifespan,
)
app.state.posthog = posthog_client
if posthog_client is not None:
    app.add_middleware(PosthogASGIMiddleware, client=posthog_client)
_slots = threading.BoundedSemaphore(get_settings().max_concurrency)
ERRORS = {
    413: {"model": ErrorResponse},
    415: {"model": ErrorResponse},
    422: {"model": ErrorResponse},
}


@app.exception_handler(ApiError)
async def _api_error(_: Request, exc: ApiError) -> JSONResponse:
    return JSONResponse(
        status_code=exc.status,
        content={"error": {"code": exc.code, "message": exc.message}},
    )


@app.exception_handler(ImageDecodeError)
async def _decode_error(_: Request, exc: ImageDecodeError) -> JSONResponse:
    return JSONResponse(
        status_code=415, content={"error": {"code": exc.code, "message": exc.message}}
    )


def _capture(event: str, properties: dict) -> None:
    """Send a PostHog event from a request; the ASGI middleware attributes it. Never fails the request."""
    if posthog_client is None:
        return
    try:
        posthog_client.capture(event, properties=properties)
    except Exception:
        log.debug("posthog capture failed", exc_info=True)


def _read_upload(file: UploadFile) -> bytes:
    limit = get_settings().max_upload_bytes
    data = file.file.read(limit + 1)
    if len(data) > limit:
        raise ApiError(
            413,
            "file_too_large",
            f"La imagen supera el máximo de {limit // (1024 * 1024)} MB.",
        )
    if not data:
        raise ApiError(422, "empty_file", "El fichero está vacío.")
    return data


@app.get("/health", response_model=HealthResponse)
def health() -> HealthResponse:
    backend = get_backend()
    return HealthResponse(
        status="ok",
        device=backend.device,
        backend=backend.name,
        models=backend.models_status(),
        version=VERSION,
        memory=container_memory(),
    )


@app.post("/v1/analyze", response_model=AnalyzeResponse, responses=ERRORS)
def analyze(
    file: UploadFile = File(...),
    mode: str = Form("single"),
    max_items: int = Form(8),
    normalize: bool = Form(True),
    boxes: str | None = Form(None),
) -> AnalyzeResponse | JSONResponse:
    """``boxes``: optional JSON list ``[{"box": [x0, y0, x1, y1], "category": str}]`` (0–1) of garments
    already located by a vision-language model; they replace the detector (see analyze_image)."""
    settings = get_settings()
    # Already-processed images (AI studio photos) keep their pixels: no WB/exposure correction.
    if not normalize:
        settings = dataclasses.replace(settings, normalize_cutout=False)
    if mode not in {"single", "multi"}:
        raise ApiError(422, "invalid_mode", "mode debe ser 'single' o 'multi'.")
    if not 1 <= max_items <= settings.max_items_limit:
        raise ApiError(
            422,
            "invalid_max_items",
            f"max_items debe estar entre 1 y {settings.max_items_limit}.",
        )
    located = None
    if boxes:
        try:
            located = json.loads(boxes)
            if not isinstance(located, list) or len(located) > settings.max_items_limit:
                raise ValueError
            for b in located:
                bx = b["box"]
                if len(bx) != 4 or not all(
                    isinstance(v, (int, float))
                    and not isinstance(v, bool)
                    and 0.0 <= v <= 1.0
                    for v in bx
                ):
                    raise ValueError
        except (ValueError, KeyError, TypeError) as exc:
            raise ApiError(
                422,
                "invalid_boxes",
                "boxes debe ser una lista de {box: [x0, y0, x1, y1] entre 0 y 1}.",
            ) from exc
    data = _read_upload(file)
    with _slots:
        result = analyze_image(
            data,
            mode=mode,
            max_items=max_items,
            backend=get_backend(),
            settings=settings,
            boxes=located,
        )
    posthog_log.info(
        "garment photo analyzed",
        extra={"mode": mode, "items_detected": len(result.get("items", []))},
    )
    _capture(
        "garment_photo_analyzed",
        {
            "mode": mode,
            "max_items": max_items,
            "items_detected": len(result.get("items", [])),
            "boxes_provided": located is not None,
            "normalize": normalize,
        },
    )
    return JSONResponse(result)


@app.post("/v1/segment/points", responses=ERRORS)
def segment_points(
    file: UploadFile = File(...), points: str = Form(...), box: str | None = Form(None)
) -> JSONResponse:
    """Manual correction: re-segment a garment from user points ``[[x, y, label], …]`` (0–1, label 1/0)."""
    try:
        pts = [(float(x), float(y), int(lbl)) for x, y, lbl in json.loads(points)]
        bx = tuple(float(v) for v in json.loads(box)) if box else None
    except (ValueError, TypeError) as exc:
        raise ApiError(422, "invalid_points", "Los puntos no son válidos.") from exc
    if any(not (0 <= x <= 1 and 0 <= y <= 1) for x, y, _ in pts) or (
        bx is not None and len(bx) != 4
    ):
        raise ApiError(
            422, "invalid_points", "Los puntos deben estar dentro de la foto."
        )
    data = _read_upload(file)
    try:
        with _slots:
            result = segment_with_points(
                data, pts, bx, backend=get_backend(), settings=get_settings()
            )  # type: ignore[arg-type]
    except ValueError as exc:
        raise ApiError(422, "segmentation_failed", str(exc)) from exc
    _capture(
        "garment_segmentation_corrected",
        {"point_count": len(pts), "box_provided": bx is not None},
    )
    return JSONResponse(result)


@app.post("/v1/matte", responses=ERRORS)
def matte(file: UploadFile = File(...), studio: bool = Form(False)) -> JSONResponse:
    """Salient-subject matte (a person for avatar backgrounds): RGBA PNG with clean edges.

    ``studio``: a generated studio photo (one item on plain light grey) cut out as the catalogue check
    cuts the final one, uncropped: the studio matting model, which keeps the white and cream garments
    the salient-subject model fades into the grey, without specks or the contact shadow, and opaque inside
    (a white stripe the model is unsure of is not left half see-through)."""
    data = _read_upload(file)
    decoded = decode_image(data)
    settings = get_settings()
    with _slots:
        backend = get_backend()
        prob = np.clip(backend.matte_studio(decoded.rgb) if studio else backend.remove_background(decoded.rgb), 0, 1)
    rgb = np.asarray(decoded.rgb)
    if studio:
        h, w = prob.shape
        rgba = make_cutout(rgb, prob, clean_mask(prob, 0.5), (0, 0, w, h), padding=0.0, max_side=max(w, h), solid=True)
        alpha = np.asarray(rgba)[:, :, 3]
    else:
        alpha = (prob * 255).round().astype(np.uint8)
        rgba = Image.fromarray(np.dstack([rgb, alpha]), mode="RGBA")
    if settings.decontaminate_edges:
        rgba = decontaminate_cutout(rgba)
    return JSONResponse(
        {
            "png_base64": encode_png_base64(rgba),
            "width": rgba.width,
            "height": rgba.height,
            "coverage": round(float((alpha > 127).mean()), 4),
        }
    )


@app.post("/v1/compare", responses=ERRORS)
def compare(
    reference: UploadFile = File(...), candidate: UploadFile = File(...)
) -> JSONResponse:
    """Detail fidelity of an image derived from a garment cutout (both RGBA PNG cutouts)."""
    try:
        ref = Image.open(io.BytesIO(_read_upload(reference)))
        cand = Image.open(io.BytesIO(_read_upload(candidate)))
        ref.load()
        cand.load()
    except (OSError, ValueError) as exc:
        raise ApiError(
            422, "invalid_image", "No se ha podido leer una de las imágenes."
        ) from exc
    return JSONResponse(compare_cutouts(ref, cand).to_dict())


@app.post("/v1/catalog/check", responses=ERRORS)
def catalog_check(
    reference: UploadFile = File(...),
    candidate: UploadFile = File(...),
    kind: str = Form("generated"),
    category: str | None = Form(None),
    subcategory: str | None = Form(None),
    ocr: bool = Form(False),
    colour_fix: bool = Form(True),
    partial: bool = Form(False),
    light: bool = Form(False),
    extra_check: bool = Form(True),
) -> JSONResponse:
    """Catalogue photo check: is ``candidate`` (an AI packshot or an official store photo) a
    professional product photo, and is it the same garment as ``reference`` (the real cutout,
    RGBA PNG)? Independent of how the garment is arranged."""
    if kind not in {"generated", "studio", "official"}:
        raise ApiError(
            422, "invalid_kind", "kind debe ser 'generated', 'studio' u 'official'."
        )
    try:
        ref = Image.open(io.BytesIO(_read_upload(reference)))
        ref.load()
    except (OSError, ValueError) as exc:
        raise ApiError(
            422, "invalid_image", "No se ha podido leer la imagen de referencia."
        ) from exc
    data = _read_upload(candidate)
    with _slots:
        result = check_catalog_photo(
            ref.convert("RGBA"),
            data,
            kind=kind,
            category=category or None,
            subcategory=subcategory or None,
            backend=get_backend(),
            settings=get_settings(),
            ocr=ocr,
            colour_fix=colour_fix,
            partial=partial,
            light=light,
            extra_check=extra_check,
        )
    if not (result.presentation.passed and result.fidelity.passed):
        posthog_log.warning(
            "catalog photo check failed",
            extra={
                "kind": kind,
                "failure_codes": ",".join(result.presentation.codes + result.fidelity.codes),
            },
        )
    _capture(
        "catalog_photo_checked",
        {
            "kind": kind,
            "category": category or None,
            "presentation_passed": result.presentation.passed,
            "fidelity_passed": result.fidelity.passed,
            "passed": result.presentation.passed and result.fidelity.passed,
            "similarity": result.fidelity.similarity,
            "failure_codes": result.presentation.codes + result.fidelity.codes,
        },
    )
    return JSONResponse(result.to_dict())


@app.post("/v1/embed/image", response_model=EmbedResponse, responses=ERRORS)
def embed_image(
    file: UploadFile = File(...), segment: bool = Form(False)
) -> JSONResponse:
    """Embedding of the whole image (catalog/product photos). With ``segment=true`` the main
    garment is cut out first, exactly like ``/v1/analyze`` (use this for user photos)."""
    data = _read_upload(file)
    backend = get_backend()
    with _slots:
        if segment:
            res = analyze_image(
                data,
                mode="single",
                max_items=1,
                backend=backend,
                settings=get_settings(),
            )
            vec = res["items"][0]["embedding"]
        else:
            vec = [
                round(float(v), 6)
                for v in embed_whole_image(backend, decode_image(data).rgb)
            ]
    return JSONResponse(
        {"embedding": vec, "model": backend.embedding_model_id, "dim": len(vec)}
    )


@app.post("/v1/embed/text", response_model=EmbedTextResponse, responses=ERRORS)
def embed_text(body: EmbedTextRequest) -> JSONResponse:
    texts = [t.strip() for t in body.texts]
    if any(not t or len(t) > 300 for t in texts):
        raise ApiError(
            422, "invalid_text", "Cada texto debe tener entre 1 y 300 caracteres."
        )
    backend = get_backend()
    emb, translated = embed_text_queries(backend, texts)
    return JSONResponse(
        {
            "embeddings": [[round(float(v), 6) for v in row] for row in emb],
            "model": backend.embedding_model_id,
            "dim": int(emb.shape[1]),
            "translated": translated,
        }
    )


@app.post("/v1/ocr", response_model=OcrResponse, responses=ERRORS)
def ocr(file: UploadFile = File(...)) -> JSONResponse:
    data = _read_upload(file)
    backend = get_backend()
    image = decode_image(data).rgb
    with _slots:
        raw = backend.ocr(image)
    text, lines = group_lines(raw)
    model = (
        "stub"
        if backend.name == "stub"
        else "easyocr:" + "+".join(get_settings().ocr_languages)
    )
    return JSONResponse(
        {
            "text": text,
            "lines": [
                {
                    "text": ln.text,
                    "confidence": round(ln.confidence, 4),
                    "bbox": [round(v, 4) for v in ln.box],
                }
                for ln in lines
            ],
            "model": model,
        }
    )
