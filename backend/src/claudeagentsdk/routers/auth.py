from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from ..crypto import encrypt_secret
from ..db import get_session
from ..dependencies import get_current_user
from ..models import APIProvider, User, UserAPIKey
from ..schemas import UserAPIKeyRead, UserAPIKeyWrite, UserRead


router = APIRouter(prefix="/api/auth", tags=["auth"])


@router.get("/profile", response_model=UserRead)
def read_profile(current_user: User = Depends(get_current_user)):
    return current_user


@router.get("/api-key", response_model=UserAPIKeyRead | None)
def get_api_key(
    current_user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
):
    key = (
        session.query(UserAPIKey)
        .filter(UserAPIKey.user_id == current_user.id, UserAPIKey.provider == APIProvider.ANTHROPIC)
        .first()
    )
    if not key:
        return None

    return UserAPIKeyRead(
        provider=key.provider,
        last_four=key.last_four,
        created_at=key.created_at,
        updated_at=key.updated_at,
    )


@router.post("/api-key", response_model=UserAPIKeyRead, status_code=status.HTTP_201_CREATED)
def upsert_api_key(
    payload: UserAPIKeyWrite,
    current_user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
):
    if payload.provider != APIProvider.ANTHROPIC:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Unsupported provider")

    api_key = payload.api_key.strip()
    if not api_key or not api_key.startswith("sk-ant-"):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid Anthropic API key")

    encrypted, last_four = encrypt_secret(api_key)

    key = (
        session.query(UserAPIKey)
        .filter(UserAPIKey.user_id == current_user.id, UserAPIKey.provider == APIProvider.ANTHROPIC)
        .first()
    )

    if key:
        key.encrypted_key = encrypted
        key.last_four = last_four
    else:
        key = UserAPIKey(user_id=current_user.id, provider=APIProvider.ANTHROPIC, encrypted_key=encrypted, last_four=last_four)
        session.add(key)

    session.commit()
    session.refresh(key)

    return UserAPIKeyRead(
        provider=key.provider,
        last_four=key.last_four,
        created_at=key.created_at,
        updated_at=key.updated_at,
    )


@router.delete("/api-key", status_code=status.HTTP_204_NO_CONTENT)
def delete_api_key(
    current_user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
):
    key = (
        session.query(UserAPIKey)
        .filter(UserAPIKey.user_id == current_user.id, UserAPIKey.provider == APIProvider.ANTHROPIC)
        .first()
    )
    if key:
        session.delete(key)
        session.commit()
