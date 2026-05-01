import json
import os
import time
from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPBearer, HTTPAuthorizationCredentials
from jose import jwt, jwk, JWTError
from app.database import get_db

security = HTTPBearer()

# Supabase project uses ES256.
# Set SUPABASE_JWT_PUBLIC_KEY in .env as the JSON-encoded JWK object, e.g.:
#   SUPABASE_JWT_PUBLIC_KEY={"alg":"ES256","crv":"P-256","kty":"EC",...}
# Obtain it from: Supabase Dashboard → Settings → API → JWT Settings → JWKS
_jwk_raw = os.environ.get("SUPABASE_JWT_PUBLIC_KEY")
if _jwk_raw:
    _SUPABASE_JWK = json.loads(_jwk_raw)
else:
    # Fallback to hardcoded value for local dev — override in production via env var.
    _SUPABASE_JWK = {
        "alg": "ES256",
        "crv": "P-256",
        "kty": "EC",
        "use": "sig",
        "x": "vLwj1Sjsx18HXXPwD2uQYmq69sZLEQD_QLNqfeE6s50",
        "y": "I94I0VxlqFyPfg2r7XEruJFBExoz55N5t11T7Z-jAzw",
    }
_PUBLIC_KEY = jwk.construct(_SUPABASE_JWK, algorithm="ES256")

# Player cache: auth_id -> (player_dict, expires_at)
# Avoids a Supabase round-trip on every authenticated request.
# TTL is short so token/points changes propagate quickly.
_PLAYER_CACHE: dict[str, tuple[dict, float]] = {}
_CACHE_TTL = 20  # seconds


def invalidate_player_cache(auth_id: str) -> None:
    """Call this after any endpoint that mutates the player row."""
    _PLAYER_CACHE.pop(auth_id, None)


def decode_supabase_token(token: str) -> str:
    """Decode a Supabase JWT and return the auth_id (sub claim)."""
    try:
        payload = jwt.decode(
            token,
            _PUBLIC_KEY,
            algorithms=["ES256"],
            options={"verify_aud": False},
        )
        auth_id = payload.get("sub")
        if not auth_id:
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid token")
        return auth_id
    except JWTError:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid token")


async def get_current_player(
    credentials: HTTPAuthorizationCredentials = Depends(security),
    db=Depends(get_db),
) -> dict:
    auth_id = decode_supabase_token(credentials.credentials)

    cached = _PLAYER_CACHE.get(auth_id)
    if cached and time.monotonic() < cached[1]:
        return cached[0]

    result = db.table("players").select("*").eq("auth_id", auth_id).limit(1).execute()
    if not result.data:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Player not found")

    player = result.data[0]
    _PLAYER_CACHE[auth_id] = (player, time.monotonic() + _CACHE_TTL)
    return player
