from typing import Optional

from fastapi import Header, HTTPException, status

from .config import get_settings


def require_runner_token(x_runner_token: Optional[str] = Header(default=None, alias="X-Runner-Token")) -> str:
    settings = get_settings()
    if not settings.runner_token:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail="Runner token not configured")
    if not x_runner_token or x_runner_token != settings.runner_token:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid runner token")
    return x_runner_token
