from __future__ import annotations

from .app import app, internal_api_secret
from .auth import generate_internal_token, require_secret


@app.function(secrets=[internal_api_secret])
def get_token():
    secret = require_secret()
    token = generate_internal_token(secret)
    print(f"Bearer {token}")
    return f"Bearer {token}"
