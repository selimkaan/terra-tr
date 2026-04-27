from __future__ import annotations
from supabase import create_client, Client
from app.config import settings

# Singleton client reused across requests.
# Supabase free tier closes idle HTTP connections after ~60s; httpx will
# transparently reconnect on the next request, so a persistent client is safe
# and avoids the ~2s TCP+TLS handshake cost on every single API call.
_client: Client | None = None


def get_db() -> Client:
    global _client
    if _client is None:
        _client = create_client(settings.supabase_url, settings.supabase_service_key)
    return _client


# ── postgrest-py 0.16 bug: maybe_single() raises APIError(code="204") when 0
# rows are found instead of returning None.  Patch it to return data=None so
# all callers' `if result.data:` guards work as expected.
class _EmptyResponse:
    data = None
    count = None

from postgrest._sync.request_builder import SyncMaybeSingleRequestBuilder  # noqa: E402
from postgrest.exceptions import APIError  # noqa: E402

_orig_maybe_execute = SyncMaybeSingleRequestBuilder.execute

def _patched_maybe_execute(self):
    try:
        r = _orig_maybe_execute(self)
    except APIError as e:
        if e.code == "204":
            return _EmptyResponse()
        raise
    return r if r is not None else _EmptyResponse()

SyncMaybeSingleRequestBuilder.execute = _patched_maybe_execute
