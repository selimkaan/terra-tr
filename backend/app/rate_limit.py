"""
Per-player sliding-window rate limiter.

Uses an in-memory token bucket per (player_id, route_group). Lightweight enough
for single-process deployment; swap to Redis if scaling to multiple workers.

Usage in a router:
    from app.rate_limit import rate_limit
    @router.post("/start")
    def start_capture(..., _=Depends(rate_limit("capture", 6, 60))):
        ...
"""
import logging
import time
from collections import defaultdict, deque
from fastapi import Depends, HTTPException, Request
from app.auth import get_current_player

log = logging.getLogger("terra")

# (player_id, group) → deque of request timestamps
_WINDOWS: dict[tuple[str, str], deque[float]] = defaultdict(deque)
_MAX_ENTRIES = 50_000  # safety cap — evict oldest entries if exceeded


def _cleanup_if_needed() -> None:
    """Evict expired entries if the total store exceeds safety cap."""
    if len(_WINDOWS) > _MAX_ENTRIES:
        now = time.monotonic()
        keys_to_drop = [k for k, dq in _WINDOWS.items() if not dq or dq[-1] < now - 120]
        for k in keys_to_drop[:len(_WINDOWS) // 4]:
            del _WINDOWS[k]


def rate_limit(group: str, max_requests: int, window_secs: int):
    """
    Returns a FastAPI dependency that enforces per-player rate limits.

    Args:
        group:        logical group name (e.g. "capture", "chat", "visit")
        max_requests: max allowed requests in the window
        window_secs:  sliding window duration in seconds
    """
    async def _check(player: dict = Depends(get_current_player)):
        key = (player["id"], group)
        now = time.monotonic()
        window = _WINDOWS[key]

        # Expire old timestamps
        cutoff = now - window_secs
        while window and window[0] < cutoff:
            window.popleft()

        if len(window) >= max_requests:
            retry_after = int(window[0] - cutoff) + 1
            raise HTTPException(
                status_code=429,
                detail=f"Too many requests — try again in {retry_after}s",
                headers={"Retry-After": str(retry_after)},
            )

        window.append(now)
        _cleanup_if_needed()

    return _check
