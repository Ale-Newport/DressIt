from pathlib import Path

from app.memory import container_memory


def _write(root: Path, rel: str, text: str) -> None:
    path = root / rel
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text)


def test_reports_the_machine_and_its_cgroup_in_gib(tmp_path):
    _write(tmp_path, "proc/meminfo", "MemTotal:       12582912 kB\nMemFree:  1 kB\nMemAvailable:    8388608 kB\n")
    _write(tmp_path, "sys/fs/cgroup/memory.max", "max\n")
    _write(tmp_path, "sys/fs/cgroup/memory.current", str(3 * 2**30))
    _write(tmp_path, "sys/fs/cgroup/memory.peak", str(9 * 2**30 + 2**29))
    _write(tmp_path, "sys/fs/cgroup/memory.events", "low 0\nhigh 0\nmax 4\noom 1\noom_kill 1\n")
    assert container_memory(tmp_path) == {
        "total_gib": 12.0,
        "available_gib": 8.0,
        "limit_gib": None,
        "used_gib": 3.0,
        "peak_gib": 9.5,
        "oom_kills": 1,
    }


def test_a_limited_cgroup_and_missing_files(tmp_path):
    _write(tmp_path, "sys/fs/cgroup/memory.max", str(6 * 2**30))
    assert container_memory(tmp_path) == {"limit_gib": 6.0}


def test_nothing_to_report_outside_linux(tmp_path):
    assert container_memory(tmp_path) is None


def test_health_says_what_it_knows(client):
    body = client.get("/health").json()
    assert "memory" in body  # None on macOS, figures in a Linux container
