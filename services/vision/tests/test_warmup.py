from app.config import get_settings
from app.models.torch_backend import TorchBackend


def test_full_warmup_loads_every_model_the_image_must_bake(monkeypatch):
    """The Docker image bakes its weights with warmup(all_models=True). A model it skips is downloaded on
    the first request, and the cloud container has no Internet access: the studio cut-out answered 500."""
    backend = TorchBackend(get_settings())
    loaded: list[str] = []
    for attr in ("_clip", "_rembg", "_studio", "_detector", "_sam"):
        lazy = getattr(backend, attr)
        monkeypatch.setattr(lazy, "_factory", lambda name=lazy.name: loaded.append(name) or object())
    backend.warmup(all_models=True)
    assert sorted(loaded) == ["background_removal", "box_segmentation", "detector", "embedding", "studio_matte"]


def test_cutout_sessions_return_their_memory(monkeypatch):
    """With ONNX Runtime's CPU arena, BiRefNet kept its ~4 GB inference peak for good, next to the other models
    (peak 6.5 GB for BiRefNet alone with the arena, 4.7 GB without)."""
    import rembg

    seen = {}
    monkeypatch.setattr(rembg, "new_session", lambda name, **kw: seen.setdefault(name, kw) and object())
    backend = TorchBackend(get_settings())
    backend._load_studio_matte()
    backend._load_rembg()
    assert seen, "no rembg session was created"
    for name, kw in seen.items():
        opts = kw.get("sess_opts")
        assert opts is not None and not opts.enable_cpu_mem_arena and not opts.enable_mem_pattern, name
