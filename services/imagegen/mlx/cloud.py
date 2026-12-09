"""The two model calls of the studio-photo server, run on Cloudflare Workers AI instead of this Mac's GPU
(AI_BACKEND=workers-ai): the same FLUX.2 klein 4B for the studio photo and try-on, and a Qwen vision-language
model for detection, naming and checks. Prompts, parsing and the attribute rules stay in server.py,
garments.py and attrs.py, unchanged.

    AI_RUN_URL    base URL that runs a model by appending its id, e.g.
                  https://api.cloudflare.com/client/v4/accounts/<account>/ai/run (REST, local runs), or the
                  DressIt Worker's /internal/ai/run (production: the Worker's AI binding, no Cloudflare token
                  in the container)
    AI_RUN_TOKEN  bearer token for that URL (a Workers AI token, or the Worker's INTERNAL_KEY)
    CF_EDIT_MODEL @cf/black-forest-labs/flux-2-klein-4b
    CF_VLM_MODEL  @cf/qwen/qwen3.8-27b

Both answer in the REST envelope {"success": true, "result": {...}}. Busy (429) and server errors are
retried with backoff; anything else is raised as it is.
"""

from __future__ import annotations

import base64
import io
import json
import os
import random
import time
import urllib.error
import urllib.request
import uuid

from PIL import Image

EDIT_MODEL = os.environ.get("CF_EDIT_MODEL", "@cf/black-forest-labs/flux-2-klein-4b")
VLM_MODEL = os.environ.get("CF_VLM_MODEL", "@cf/qwen/qwen3.8-27b")
MAX_REFERENCES = 4  # klein on Workers AI: input_image_0 … input_image_3
ATTEMPTS = 4


class CloudError(RuntimeError):
    def __init__(self, status: int, message: str) -> None:
        super().__init__(f"Workers AI {status}: {message}")
        self.status = status


def _post(model: str, body: bytes, content_type: str, timeout: float) -> dict:
    base = os.environ.get("AI_RUN_URL", "").rstrip("/")
    token = os.environ.get("AI_RUN_TOKEN", "")
    if not base or not token:
        raise CloudError(503, "AI_RUN_URL / AI_RUN_TOKEN not set")
    last: CloudError | None = None
    for attempt in range(ATTEMPTS):
        req = urllib.request.Request(
            f"{base}/{model}",
            data=body,
            method="POST",
            headers={"authorization": f"Bearer {token}", "content-type": content_type},
        )
        try:
            with urllib.request.urlopen(req, timeout=timeout) as res:
                d = json.load(res)
            if not d.get("success", True):
                raise CloudError(502, json.dumps(d.get("errors"))[:300])
            return d.get("result", d)
        except urllib.error.HTTPError as e:
            last = CloudError(e.code, e.read()[:300].decode("utf-8", "replace"))
            if e.code != 429 and e.code < 500:
                raise last from None
        except (urllib.error.URLError, TimeoutError) as e:
            last = CloudError(504, str(e))
        time.sleep(min(8.0, 0.5 * 2**attempt) + random.random() * 0.3)
    raise last or CloudError(502, "no answer")


def _jpeg(img: Image.Image, quality: int = 92) -> bytes:
    buf = io.BytesIO()
    img.convert("RGB").save(buf, format="JPEG", quality=quality)
    return buf.getvalue()


def ask_vlm(images: list[Image.Image], question: str, max_tokens: int, timeout: float = 120) -> str:
    """One deterministic answer about the images (already shrunk by the caller), thinking off: JSON only."""
    content: list[dict] = [{"type": "text", "text": question}]
    for img in images:
        b64 = base64.b64encode(_jpeg(img)).decode()
        content.append({"type": "image_url", "image_url": {"url": f"data:image/jpeg;base64,{b64}"}})
    body = {
        "messages": [{"role": "user", "content": content}],
        "max_tokens": max_tokens,
        "temperature": 0,
        "chat_template_kwargs": {"enable_thinking": False},
    }
    r = _post(VLM_MODEL, json.dumps(body).encode(), "application/json", timeout)
    text = r.get("response")
    if text is None:
        choices = r.get("choices") or [{}]
        text = (choices[0].get("message") or {}).get("content")
    if not isinstance(text, str):  # some models answer already-parsed JSON
        text = json.dumps(text) if text is not None else ""
    return text


FLAGGED_SEEDS = 2  # seeds tried when Workers AI's output filter blocks an image (code 3030)
OUTPUT_REFUSED = 422
# The Worker refuses calls past the month's AI budget (AI_MONTHLY_BUDGET_CENTS): final, never retried.
BUDGET_REACHED = 402  # final: the provider will not draw this garment (the API keeps the user's own cutout)


def edit(prompt: str, refs: list[Image.Image], width: int, height: int, steps: int, seed: int, timeout: float = 120) -> bytes:
    """The edited image (JPEG bytes as Workers AI returns them) from the prompt and up to four references.

    Workers AI's output filter blocks images that reproduce a brand's logo from the reference ("Your output
    has been flagged", code 3030): 10 of the 29 ALTA garments on the first seed, every one of them branded
    (docs/evidence/cloud-benchmark-2026-12.md). A second seed passes for some; a third rescued 1 of 29 and
    put that photo over 30 s, so two are tried. Then the refusal is final (422): another attempt would
    be refused again and still billed."""
    if not 1 <= len(refs) <= MAX_REFERENCES:
        raise ValueError(f"between 1 and {MAX_REFERENCES} reference images")
    for i in range(FLAGGED_SEEDS):
        try:
            return _edit_once(prompt, refs, width, height, steps, seed + i * 7919, timeout)
        except CloudError as e:
            if "flagged" not in str(e):
                raise
    raise CloudError(OUTPUT_REFUSED, "output flagged by the provider's filter for every seed tried")


def _edit_once(prompt: str, refs: list[Image.Image], width: int, height: int, steps: int, seed: int, timeout: float) -> bytes:
    boundary = uuid.uuid4().hex
    parts: list[bytes] = []

    def field(name: str, value: bytes, filename: str | None = None, ctype: str | None = None) -> None:
        head = f'--{boundary}\r\ncontent-disposition: form-data; name="{name}"'
        if filename:
            head += f'; filename="{filename}"'
        if ctype:
            head += f"\r\ncontent-type: {ctype}"
        parts.append(head.encode() + b"\r\n\r\n" + value + b"\r\n")

    field("prompt", prompt.encode())
    field("width", str(width).encode())
    field("height", str(height).encode())
    field("steps", str(steps).encode())
    field("seed", str(seed).encode())
    for i, r in enumerate(refs):
        # PNG keeps lettering and knit texture of the references exactly (they are already ≤ 0.8 MP).
        buf = io.BytesIO()
        r.convert("RGB").save(buf, format="PNG")
        field(f"input_image_{i}", buf.getvalue(), f"ref{i}.png", "image/png")
    body = b"".join(parts) + f"--{boundary}--\r\n".encode()
    r = _post(EDIT_MODEL, body, f"multipart/form-data; boundary={boundary}", timeout)
    image = r.get("image")
    if not image:
        raise CloudError(502, "no image in the answer")
    return base64.b64decode(image)
