"""Tiny in-process, single-flight TTL cache for expensive public read endpoints.

A page view fires several public GETs at once and they recompute the same aggregates.
This keeps each computed result for a few seconds per (route, params) key, lets only one
caller compute a given key at a time (the others wait and reuse the result), and drops
everything as soon as this process commits a write: the Database write generation is part
of every key. Errors are never cached. Set AIWATCHDOGS_READ_CACHE_TTL=0 to disable.
"""

from __future__ import annotations

import os
import threading
import time
from collections import OrderedDict
from collections.abc import Callable, Hashable
from typing import Any, TypeVar

T = TypeVar("T")

DEFAULT_TTL_SECONDS = 5.0
_MAX_ENTRIES = 512


def read_cache_ttl_from_env() -> float:
    raw = os.environ.get("AIWATCHDOGS_READ_CACHE_TTL", "").strip()
    if not raw:
        return DEFAULT_TTL_SECONDS
    try:
        return max(0.0, float(raw))
    except ValueError:
        return DEFAULT_TTL_SECONDS


class ReadCache:
    def __init__(
        self,
        generation: Callable[[], int],
        ttl_seconds: float | None = None,
        *,
        max_entries: int | None = None,
    ) -> None:
        self._generation = generation
        self.ttl = read_cache_ttl_from_env() if ttl_seconds is None else max(0.0, ttl_seconds)
        self._max_entries_override = max_entries
        self._lock = threading.Lock()
        self._last_generation: int | None = None
        self._entries: OrderedDict[Hashable, tuple[float, Any]] = OrderedDict()
        self._key_locks: dict[Hashable, threading.Lock] = {}

    def _max_entries(self) -> int:
        raw = self._max_entries_override if self._max_entries_override is not None else _MAX_ENTRIES
        return max(1, int(raw))

    def _fresh(self, key: Hashable) -> tuple[bool, Any]:
        entry = self._entries.get(key)
        if entry is not None:
            if entry[0] > time.monotonic():
                self._entries.move_to_end(key)
                return True, entry[1]
            self._entries.pop(key, None)
        return False, None

    def get_or_compute(self, route: str, params: Hashable, compute: Callable[[], T]) -> T:
        if self.ttl <= 0:
            return compute()
        gen = self._generation()
        key = (gen, route, params)
        max_entries = self._max_entries()
        with self._lock:
            if self._last_generation != gen:
                self._entries.clear()
                self._key_locks = {k: lk for k, lk in self._key_locks.items() if lk.locked()}
                self._last_generation = gen
            hit, value = self._fresh(key)
            if hit:
                return value
            key_lock = self._key_locks.setdefault(key, threading.Lock())
            if len(self._key_locks) > 2 * max_entries:
                self._prune(gen)
                self._key_locks.setdefault(key, key_lock)
        with key_lock:
            with self._lock:
                hit, value = self._fresh(key)
                if hit:
                    return value
            value = compute()
            with self._lock:
                if self._generation() == gen:
                    self._entries[key] = (time.monotonic() + self.ttl, value)
                    self._entries.move_to_end(key)
                    if len(self._entries) > self._max_entries():
                        self._prune(gen)
            return value

    def _prune(self, generation: int) -> None:
        now = time.monotonic()
        max_entries = self._max_entries()
        stale_keys = [k for k, v in self._entries.items() if v[0] <= now or k[0] != generation]
        for k in stale_keys:
            self._entries.pop(k, None)
        while len(self._entries) > max_entries:
            self._entries.popitem(last=False)
        self._key_locks = {
            k: lk for k, lk in self._key_locks.items() if k in self._entries or lk.locked()
        }

    def clear(self) -> None:
        with self._lock:
            self._entries.clear()
            self._key_locks = {k: lk for k, lk in self._key_locks.items() if lk.locked()}
