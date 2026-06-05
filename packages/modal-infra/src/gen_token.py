from __future__ import annotations

from .app import app, internal_api_secret
from .auth import generate_internal_token, require_secret
from .log_config import configure_logging, get_logger

configure_logging()
log = get_logger("gen_token")


@app.function(secrets=[internal_api_secret])
def get_token():
    secret = require_secret()
    token = generate_internal_token(secret)
    # Never log the token itself — it is an HMAC bearer credential. Emit a
    # redacted marker for auditability; the caller reads the value via the
    # return (e.g. `modal run src/gen_token.py`).
    log.info("gen_token.issued", token="Bearer <redacted>")
    return f"Bearer {token}"
