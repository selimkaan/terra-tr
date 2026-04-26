from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.routers import bases, capture, teams, chat, leaderboard, players, friends, visit, admin

app = FastAPI(
    title="Terra API",
    description="GPS territory war game — city-scale capture mechanics",
    version="0.1.0",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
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


@app.get("/health")
def health():
    return {"status": "ok"}
