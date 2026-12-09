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
