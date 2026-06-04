"""
Modal function definitions for agent-coordinator API.

The production HTTP surface lives in ``web_api.py`` (auth + URL validation +
structured logging). This module retains only the ``health_check`` Modal
function used by the ``cli.py`` local entrypoint for development smoke checks.

Note: Uses lazy imports to avoid pydantic dependency at module load time.
"""

from __future__ import annotations

from .app import app, function_image


# Health check endpoint
@app.function(image=function_image)
def health_check() -> dict:
    """Health check endpoint."""
    return {
        "status": "healthy",
        "service": "open-inspect-modal",
    }
