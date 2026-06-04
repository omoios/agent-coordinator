"""Provider → API-key env-var mapping, loaded from the shared JSON.

``provider_secret_map.json`` is the single source of truth shared with
``bin/write-auth.js`` (see the ``duplicate-provider-mapping`` gap). This module
loads it once at import time and exposes the provider→env-var view that the
bridge uses for 401/403 auth-error remediation.

Provider-neutral by construction: there is no default provider. Callers that
need a remediation hint for an unknown provider must handle a missing key
themselves (``.get(provider)`` returns ``None``) rather than receiving a
fabricated default.
"""

import json
from pathlib import Path

_MAP_PATH = Path(__file__).parent / "provider_secret_map.json"


def _load_provider_secret_map() -> dict[str, str]:
    """Build the canonical ``{provider: env_var}`` map from the shared JSON.

    The first non-alias entry per provider supplies that provider's canonical
    env var; later entries (including ``alias`` ones) do not overwrite it.
    """
    raw = json.loads(_MAP_PATH.read_text())
    mapping: dict[str, str] = {}
    for entry in raw["providers"]:
        provider = entry["provider"]
        if entry.get("alias"):
            continue
        mapping.setdefault(provider, entry["var"])
    return mapping


# Provider name → expected env var / secret name mapping.
# Used in 401/403 error remediation to tell the user which secret is needed.
PROVIDER_SECRET_MAP: dict[str, str] = _load_provider_secret_map()
