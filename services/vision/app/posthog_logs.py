"""PostHog log capture (OpenTelemetry OTLP) for the vision service.

Only the dedicated ``vision.posthog`` logger is exported: the service's other loggers (and the root
logger) are NOT attached to the exporter. To route every existing log into PostHog as well, attach the
returned handler to the root logger, i.e. ``logging.getLogger().addHandler(handler)``.

Needs ``opentelemetry-api``, ``opentelemetry-sdk`` and ``opentelemetry-exporter-otlp``. Without them or
without ``POSTHOG_PROJECT_TOKEN`` the logger stays a plain local logger and nothing is exported.
"""

from __future__ import annotations

import logging
from typing import Any

from .config import VERSION, get_settings

# Dedicated logger: the only one wired to the PostHog exporter.
posthog_log = logging.getLogger("vision.posthog")

_logger_provider: Any = None


def setup_posthog_logs() -> None:
    """Attach an OTLP log exporter to ``vision.posthog``. Idempotent; never raises."""
    global _logger_provider
    if _logger_provider is not None:
        return
    settings = get_settings()
    token = (settings.posthog_project_token or "").strip()
    if not token:
        return  # already warned about the missing token when the PostHog client was built
    try:
        from opentelemetry.exporter.otlp.proto.http._log_exporter import OTLPLogExporter
        from opentelemetry.sdk._logs import LoggerProvider, LoggingHandler
        from opentelemetry.sdk._logs.export import BatchLogRecordProcessor
        from opentelemetry.sdk.resources import Resource

        provider = LoggerProvider(
            resource=Resource.create({"service.name": "dressit-vision", "service.version": VERSION})
        )
        exporter = OTLPLogExporter(
            endpoint=f"{settings.posthog_host.rstrip('/')}/i/v1/logs",
            headers={"Authorization": f"Bearer {token}"},
        )
        # Batched and sent from a background thread: nothing here waits on PostHog.
        provider.add_log_record_processor(BatchLogRecordProcessor(exporter))
        posthog_log.addHandler(LoggingHandler(level=logging.INFO, logger_provider=provider))
        posthog_log.setLevel(logging.INFO)
        _logger_provider = provider
    except Exception:
        logging.getLogger("vision").warning(
            "PostHog log export could not be configured", exc_info=True
        )


def flush_posthog_logs(timeout_millis: int = 2000) -> None:
    """Best-effort flush at shutdown; never raises."""
    if _logger_provider is None:
        return
    try:
        _logger_provider.force_flush(timeout_millis)
    except Exception:
        pass
