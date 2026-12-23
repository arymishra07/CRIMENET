"""The one check every route uses: the shared key the server sends with each request."""
import hmac
import os
from typing import Optional

from fastapi import Header, HTTPException


def service_keys() -> list:
    """The present key and, while it is being changed, the one before."""
    keys = (os.environ.get("INTERNAL_SERVICE_KEY"), os.environ.get("INTERNAL_SERVICE_KEY_PREVIOUS"))
    return [key.encode() for key in keys if key]


def is_service_key(sent: Optional[str]) -> bool:
    # The list is built first: every key is compared, so the time does not tell which one was right.
    return sent is not None and any([hmac.compare_digest(sent.encode(), key) for key in service_keys()])


async def verify_internal_key(x_internal_service_key: Optional[str] = Header(None)):
    if not os.environ.get("INTERNAL_SERVICE_KEY"):
        # No built-in fallback: a guessable key would open the service to anyone on the network.
        raise HTTPException(status_code=503, detail="Not configured: INTERNAL_SERVICE_KEY is not set")
    if not is_service_key(x_internal_service_key):
        raise HTTPException(status_code=401, detail="Invalid internal service key")
    return x_internal_service_key
