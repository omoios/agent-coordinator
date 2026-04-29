from __future__ import annotations

import hashlib
import hmac
import os
import time

import modal

app = modal.App("gen-token")

internal_api_secret = modal.Secret.from_name("internal-api")


@app.function(secrets=[internal_api_secret])
def get_token():
    secret = os.environ["MODAL_API_SECRET"]
    timestamp_str = str(int(time.time() * 1000))
    signature = hmac.new(
        secret.encode("utf-8"),
        timestamp_str.encode("utf-8"),
        hashlib.sha256,
    ).hexdigest()
    token = f"{timestamp_str}.{signature}"
    allowed_hosts = os.environ.get("ALLOWED_CONTROL_PLANE_HOSTS", "NOT SET")
    return {
        "token": f"Bearer {token}",
        "allowed_hosts": allowed_hosts,
    }


@app.local_entrypoint()
def main():
    result = get_token.remote()
    import json
    print(json.dumps(result, indent=2))
