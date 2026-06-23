"""
Bounded TTL cache — drop-in replacement for the unbounded dict caches.

Evicts the oldest entry when max_size is reached. Thread-safe via OrderedDict
move_to_end (CPython GIL) — sufficient for single-process FastAPI.
"""
from __future__ import annotations
import time
from collections import OrderedDict
from typing import TypeVar

V = TypeVar("V")


class BoundedTTLCache:
    """Dict-like cache with a max entry count and per-entry TTL."""

    def __init__(self, max_size: int = 1024, ttl: float = 30.0):
        self._max_size = max_size
        self._ttl = ttl
        self._store: OrderedDict[str, tuple[object, float]] = OrderedDict()

    def get(self, key: str) -> object | None:
        entry = self._store.get(key)
        if entry is None:
            return None
        value, expires_at = entry
        if time.monotonic() > expires_at:
            self._store.pop(key, None)
            return None
        self._store.move_to_end(key)
        return value

    def set(self, key: str, value: object, ttl: float | None = None) -> None:
        expires_at = time.monotonic() + (ttl if ttl is not None else self._ttl)
        if key in self._store:
            self._store.move_to_end(key)
        self._store[key] = (value, expires_at)
        while len(self._store) > self._max_size:
            self._store.popitem(last=False)

    def invalidate(self, key: str) -> None:
        self._store.pop(key, None)

    def invalidate_prefix(self, prefix: str) -> None:
        keys = [k for k in self._store if k.startswith(prefix)]
        for k in keys:
            self._store.pop(k, None)

    def clear(self) -> None:
        self._store.clear()

    def __contains__(self, key: str) -> bool:
        return self.get(key) is not None


def invalidate_all(city_id: str | None, auth_id: str | None = None) -> None:
    """Invalidate player, bases, and leaderboard caches in one call.

    Call this after any mutation that affects points, ownership, or player state.
    Using a single function prevents the human error of forgetting one of the
    three separate invalidation calls.
    """
    # Import here to avoid circular imports — these modules import cache.py.
    from app.auth import invalidate_player_cache
    from app.routers.bases import invalidate_bases_cache
    from app.routers.leaderboard import invalidate_leaderboard_cache

    if auth_id:
        invalidate_player_cache(auth_id)
    invalidate_bases_cache(city_id)
    if city_id:
        invalidate_leaderboard_cache(city_id)
    else:
        # Global player — clear all leaderboard caches
        from app.routers.leaderboard import _LEADERBOARD_CACHE, _PPH_CACHE
        _LEADERBOARD_CACHE.clear()
        _PPH_CACHE.clear()
