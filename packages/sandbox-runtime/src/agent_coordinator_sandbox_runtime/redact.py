"""Shared git-stderr credential redaction.

Both the bridge (push handler) and the entrypoint (git sync) capture git
stderr and forward it to the control plane / logs. Git error messages can echo
back credential-bearing URLs (``https://user:token@host/...``) and, in the
entrypoint's case, the bare clone token. This module is the single source of
truth for scrubbing those secrets before they leave the sandbox.

The previous implementations lived independently in ``bridge.py`` and
``entrypoint.py`` (see the ``duplicate-redact-stderr`` gap). The two callers
differ only in one optional step: the entrypoint also replaces a known bare
token and the authenticated→unauthenticated clone URL. That behavior is
preserved here via optional parameters, so callers stay functionally identical.
"""

import re

# Collapse any inline HTTP basic-auth credentials (``user:pass@host``) to
# ``***@host``. Shared by both callers as the always-on final pass.
_INLINE_CREDENTIAL_RE = re.compile(r"(https?://)([^/\s@]+)@")


def redact_git_stderr(
    stderr_text: str,
    *,
    bare_token: str | None = None,
    authenticated_url: str | None = None,
    unauthenticated_url: str | None = None,
) -> str:
    """Scrub credential-bearing values from git stderr.

    Args:
        stderr_text: Raw git stderr to redact.
        bare_token: When provided, every literal occurrence is replaced with
            ``***``. Used by the entrypoint, which knows the clone token.
        authenticated_url: When provided alongside ``unauthenticated_url``, the
            authenticated clone URL is swapped for its credential-free form
            before the bare-token / inline-credential passes run. Used by the
            entrypoint.
        unauthenticated_url: The credential-free counterpart of
            ``authenticated_url``.

    Returns:
        The redacted stderr text. The inline-credential collapse always runs,
        so even unknown ``user:pass@host`` URLs are masked.
    """
    redacted = stderr_text

    if authenticated_url and unauthenticated_url:
        redacted = redacted.replace(authenticated_url, unauthenticated_url)

    if bare_token:
        redacted = redacted.replace(bare_token, "***")

    return _INLINE_CREDENTIAL_RE.sub(r"\1***@", redacted)
