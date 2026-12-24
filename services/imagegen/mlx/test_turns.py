"""Whose turn it is on the GPU (no model needed):

services/imagegen/.mflux-venv/bin/python -m pytest services/imagegen/mlx/test_turns.py
"""

import threading

from turns import AGE_S, BACKGROUND, EXPRESS, LEND_S, NAME, NORMAL, Turns, level


class Clock:
    now = 0.0

    def __call__(self) -> float:
        return self.now


def held(t: Turns) -> threading.Event:
    """Keeps the worker busy until the returned event is set, so requests pile up behind it."""
    started, go = threading.Event(), threading.Event()
    t.submit(lambda: (started.set(), go.wait(5)), priority=NAME)
    assert started.wait(5)
    return go


def test_the_most_awaited_goes_first_and_equals_in_order_of_arrival():
    t, done = Turns(), []
    go = held(t)
    futures = [t.submit(done.append, name, priority=p) for name, p in [("look", BACKGROUND), ("final 1", NORMAL), ("final 2", NORMAL), ("first photo", EXPRESS), ("name", NAME)]]
    go.set()
    [f.result(5) for f in futures]
    assert done == ["name", "first photo", "final 1", "final 2", "look"]


def test_a_running_photo_lets_a_new_photo_through_between_steps():
    t, log = Turns(), []
    step, more = threading.Event(), threading.Event()

    def final():
        log.append("step 1")
        step.set()
        more.wait(5)
        t.breathe()
        log.append("step 2")
        return "photo"

    f = t.submit(final)
    assert step.wait(5)
    waiting = [t.submit(log.append, "another final"), t.submit(log.append, "first photo", priority=EXPRESS), t.submit(log.append, "name", priority=NAME)]
    more.set()
    assert f.result(5) == "photo"
    [w.result(5) for w in waiting]
    assert log == ["step 1", "name", "first photo", "step 2", "another final"]


def test_a_first_photo_only_gives_way_to_names():
    t, log = Turns(), []
    go = held(t)
    first = t.submit(lambda: (t.breathe(), log.append("drawn")), priority=EXPRESS)
    others = [t.submit(log.append, "other first photo", priority=EXPRESS)]
    go.set()
    first.result(5)
    [o.result(5) for o in others]
    assert log == ["drawn", "other first photo"]


def test_a_running_photo_lends_a_bounded_time():
    clock, log = Clock(), []
    t = Turns(clock)

    def express(n):
        clock.now += LEND_S
        log.append(n)

    go = held(t)
    final = t.submit(lambda: (t.breathe(), log.append("final")), priority=NORMAL)
    go.set()
    final.result(5)
    log.clear()

    started, more = threading.Event(), threading.Event()
    final = t.submit(lambda: (started.set(), more.wait(5), t.breathe(), log.append("final")), priority=NORMAL)
    assert started.wait(5)
    expresses = [t.submit(express, n, priority=EXPRESS) for n in (1, 2)]
    more.set()
    final.result(5)
    [e.result(5) for e in expresses]
    assert log == [1, "final", 2]


def test_nobody_waits_forever():
    clock, log = Clock(), []
    t = Turns(clock)
    go = held(t)
    old = t.submit(log.append, "old final", priority=NORMAL)
    clock.now += AGE_S
    new = t.submit(log.append, "new first photo", priority=EXPRESS)
    go.set()
    old.result(5)
    new.result(5)
    assert log == ["old final", "new first photo"]


def test_an_error_reaches_who_asked_and_the_worker_goes_on():
    t = Turns()

    def broken():
        raise ValueError("bad size")

    try:
        t.submit(broken).result(5)
        raise AssertionError("no error")
    except ValueError as e:
        assert str(e) == "bad size"
    assert t.submit(lambda: 7).result(5) == 7


def test_only_known_priorities_are_taken_from_a_request():
    assert [level(v) for v in ("name", "express", "background", "root", 0, None)] == [NAME, EXPRESS, BACKGROUND, NORMAL, NORMAL, NORMAL]
