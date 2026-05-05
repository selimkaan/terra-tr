import json
import logging
import os
from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPBearer, HTTPAuthorizationCredentials
from jose import jwt, jwk, JWTError
from app.database import get_db
from app.cache import BoundedTTLCache
from app.config import settings as app_settings

log = logging.getLogger("terra")
security = HTTPBearer()

# Supabase project uses ES256.
# Set SUPABASE_JWT_PUBLIC_KEY in .env as the JSON-encoded JWK object, e.g.:
#   SUPABASE_JWT_PUBLIC_KEY={"alg":"ES256","crv":"P-256","kty":"EC",...}
# Obtain it from: Supabase Dashboard → Settings → API → JWT Settings → JWKS
_jwk_raw = os.environ.get("SUPABASE_JWT_PUBLIC_KEY")
if _jwk_raw:
    _SUPABASE_JWK = json.loads(_jwk_raw)
else:
    if app_settings.environment != "development":
        raise RuntimeError(
            "SUPABASE_JWT_PUBLIC_KEY is not set. "
            "This is required in production. Set the env var to your project's JWK "
            "(Supabase Dashboard → Settings → API → JWT Settings → JWKS)."
        )
    _SUPABASE_JWK = {
        "alg": "ES256",
        "crv": "P-256",
        "kty": "EC",
        "use": "sig",
        "x": "vLwj1Sjsx18HXXPwD2uQYmq69sZLEQD_QLNqfeE6s50",
        "y": "I94I0VxlqFyPfg2r7XEruJFBExoz55N5t11T7Z-jAzw",
    }
_PUBLIC_KEY = jwk.construct(_SUPABASE_JWK, algorithm="ES256")

# Player cache: auth_id -> player_dict
# Avoids a Supabase round-trip on every authenticated request.
# TTL is short so token/points changes propagate quickly.
# Bounded to 2048 entries to prevent unbounded memory growth.
_PLAYER_CACHE = BoundedTTLCache(max_size=2048, ttl=20)


def invalidate_player_cache(auth_id: str) -> None:
    """Call this after any endpoint that mutates the player row."""
    _PLAYER_CACHE.invalidate(auth_id)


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
    if cached is not None:
        return cached

    result = db.table("players").select("*").eq("auth_id", auth_id).limit(1).execute()
    if not result.data:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Player not found")

    player = result.data[0]
    _PLAYER_CACHE.set(auth_id, player)
    return player
