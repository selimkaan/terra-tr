import logging
from contextlib import asynccontextmanager
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.routers import bases, capture, teams, chat, leaderboard, players, friends, admin, visit, battles, notifications, titles, awards, stickers
from app.database import get_db

log = logging.getLogger("terra")


@asynccontextmanager
async def lifespan(app: FastAPI):
    # Pre-warm the Supabase connection and verify the DB is reachable.
    # Fail loudly on startup rather than accepting traffic we can't serve.
    try:
        result = get_db().table("cities").select("id").limit(1).execute()
        log.info("DB connection OK — %d city(ies) found", len(result.data or []))
    except Exception as e:
        log.error("DB connection FAILED at startup: %s", e)
        raise RuntimeError(f"Cannot reach database: {e}") from e
    yield


app = FastAPI(
    title="Terra API",
    description="GPS territory war game — city-scale capture mechanics",
    version="1.0.0",
    lifespan=lifespan,
)

# CORS: allow_origins=["*"] + allow_credentials=True is rejected by browsers.
# Use permissive origins without credentials for now (mobile app uses Bearer tokens,
# not cookies, so allow_credentials is not needed).
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(players.router,     prefix="/v1/players",     tags=["players"])
app.include_router(bases.router,       prefix="/v1/bases",       tags=["bases"])
app.include_router(capture.router,     prefix="/v1/capture",     tags=["capture"])
app.include_router(teams.router,       prefix="/v1/teams",       tags=["teams"])
app.include_router(chat.router,        prefix="/v1/chat",        tags=["chat"])
app.include_router(leaderboard.router, prefix="/v1/leaderboard", tags=["leaderboard"])
app.include_router(friends.router,     prefix="/v1/friends",     tags=["friends"])
app.include_router(visit.router,       prefix="/v1/visit",       tags=["visit"])
app.include_router(admin.router,       prefix="/v1/admin",       tags=["admin"])
app.include_router(battles.router,       prefix="/v1/battles",       tags=["battles"])
app.include_router(notifications.router, prefix="/v1/notifications", tags=["notifications"])
app.include_router(titles.router,        prefix="/v1/titles",        tags=["titles"])
app.include_router(awards.router,        prefix="/v1/awards",        tags=["awards"])
app.include_router(stickers.router,      prefix="/v1/stickers",      tags=["stickers"])


@app.get("/health")
def health():
    """Shallow health check — confirms the process is alive."""
    return {"status": "ok"}


@app.get("/health/deep")
def health_deep():
    """Deep health check — verifies DB connectivity. Use for load balancer health checks."""
    from fastapi.responses import JSONResponse
    try:
        result = get_db().table("cities").select("id").limit(1).execute()
        return {"status": "ok", "db": "connected", "cities": len(result.data or [])}
    except Exception as e:
        log.error("Deep health check failed: %s", e)
        return JSONResponse(
            status_code=503,
            content={"status": "degraded", "db": "unreachable"},
        )
