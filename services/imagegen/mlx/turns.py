"""Whose turn it is on the GPU: one worker thread, the shortest and most awaited requests first.

Every model call used to wait in one line, first come first served: with a few users at once, naming a new
photo (~1.5 s) and drawing its first studio photo (~5 s) waited behind other people's final photos and
try-ons (15-25 s each). Now requests have a priority, and an urgent one does not even wait for the running
photo to end: it runs between two of its denoising steps (``breathe``), on the same thread, and the photo
goes on where it was.

- NAME: the quick look at a photo just taken, ~1.5 s;
- EXPRESS: its first studio photo, ~5 s;
- NORMAL: descriptions, final photos, checks, a try-on someone asked for;
- BACKGROUND: the calendar's looks, made ahead of time.

Nobody waits forever: after AGE_S a request goes ahead of newer ones of the level above, and a running photo
lends at most LEND_S seconds.
"""

from __future__ import annotations

import threading
import time
from collections.abc import Callable
from concurrent.futures import Future, ThreadPoolExecutor

NAME, EXPRESS, NORMAL, BACKGROUND = range(4)
LEVELS = {"name": NAME, "express": EXPRESS, "normal": NORMAL, "background": BACKGROUND}
AGE_S = 45.0
LEND_S = 20.0


def level(value: object, default: int = NORMAL) -> int:
    """The priority a request asks for by name; anything else is ``default``."""
    return LEVELS.get(value, default) if isinstance(value, str) else default


class Pool(ThreadPoolExecutor):
    """The cloud has no local GPU to share: requests run side by side and priorities mean nothing."""

    def submit(self, fn: Callable, /, *args, priority: int = NORMAL) -> Future:  # type: ignore[override]
        return super().submit(fn, *args)


class _Turn:
    def __init__(self, seq: int, priority: int, fn: Callable, args: tuple, at: float) -> None:
        self.seq, self.priority, self.fn, self.args, self.at = seq, priority, fn, args, at
        self.future: Future = Future()
        self.lent = 0.0


class Turns:
    """A one-thread executor with priorities (MLX streams belong to the thread that created them)."""

    def __init__(self, clock: Callable[[], float] = time.monotonic) -> None:
        self._clock = clock
        self._waiting: list[_Turn] = []
        self._change = threading.Condition()
        self._seq = 0
        self._running: list[_Turn] = []  # the running request and, on top, the one it is lending its turn to
        self._thread = threading.Thread(target=self._loop, name="mlx", daemon=True)
        self._thread.start()

    def submit(self, fn: Callable, /, *args, priority: int = NORMAL) -> Future:
        with self._change:
            self._seq += 1
            turn = _Turn(self._seq, priority, fn, args, self._clock())
            self._waiting.append(turn)
            self._change.notify()
        return turn.future

    def _order(self, turn: _Turn) -> tuple[int, int]:
        waited_long = self._clock() - turn.at >= AGE_S
        return (max(NAME, turn.priority - 1) if waited_long else turn.priority, turn.seq)

    def _take(self, allowed: Callable[[_Turn], bool] = lambda _: True) -> _Turn | None:
        """The next request among the allowed ones (with the lock held)."""
        turn = min(filter(allowed, self._waiting), key=self._order, default=None)
        if turn:
            self._waiting.remove(turn)
        return turn

    def _run(self, turn: _Turn) -> None:
        if not turn.future.set_running_or_notify_cancel():
            return
        self._running.append(turn)
        try:
            result = turn.fn(*turn.args)
        except BaseException as e:  # noqa: BLE001 — handed to whoever waits for it
            turn.future.set_exception(e)
        else:
            turn.future.set_result(result)
        finally:
            self._running.pop()

    def _loop(self) -> None:
        while True:
            with self._change:
                while not self._waiting:
                    self._change.wait()
                turn = self._take()
            if turn:
                self._run(turn)

    def breathe(self) -> float:
        """Called by a long request on the worker thread at a point where it can pause: runs the urgent
        requests waiting (more urgent than itself, NAME or EXPRESS) and returns the seconds lent."""
        if not self._running or threading.current_thread() is not self._thread:
            return 0.0
        me = self._running[-1]
        start = self._clock()
        while True:
            left = LEND_S - me.lent
            with self._change:
                turn = self._take(lambda t: t.priority < me.priority and (t.priority == NAME or (t.priority == EXPRESS and left > 0)))
            if not turn:
                return self._clock() - start
            t0 = self._clock()
            self._run(turn)
            me.lent += self._clock() - t0
