"""How much memory this container has and has used, for /health.

In the cloud the service runs in a virtual machine of a fixed size (MemTotal) and dies with no message of its
own when it runs out: these figures are the only way to see the size it really got and how close it came.
"""

from __future__ import annotations

from pathlib import Path

GIB = 2**30


def _gib(n: int) -> float:
    return round(n / GIB, 2)


def container_memory(root: Path = Path("/")) -> dict[str, float | int | None] | None:
    """GiB of the machine (total, available) and of the cgroup (limit, used, peak), and the kernel's
    out-of-memory kills. Only what can be read; None where none of it exists (macOS)."""
    out: dict[str, float | int | None] = {}
    try:
        meminfo = dict(line.split(":", 1) for line in (root / "proc/meminfo").read_text().splitlines() if ":" in line)
        for field, key in (("MemTotal", "total_gib"), ("MemAvailable", "available_gib")):
            if field in meminfo:
                out[key] = _gib(int(meminfo[field].split()[0]) * 1024)
    except (OSError, ValueError):
        pass
    cgroup = root / "sys/fs/cgroup"
    try:
        limit = (cgroup / "memory.max").read_text().strip()
        out["limit_gib"] = None if limit == "max" else _gib(int(limit))
    except (OSError, ValueError):
        pass
    for name, key in (("memory.current", "used_gib"), ("memory.peak", "peak_gib")):
        try:
            out[key] = _gib(int((cgroup / name).read_text().strip()))
        except (OSError, ValueError):
            pass
    try:
        events = dict(line.split() for line in (cgroup / "memory.events").read_text().splitlines())
        out["oom_kills"] = int(events.get("oom_kill", 0))
    except (OSError, ValueError):
        pass
    return out or None
