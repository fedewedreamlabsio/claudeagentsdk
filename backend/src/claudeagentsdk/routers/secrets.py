from __future__ import annotations

from typing import List
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from ..crypto import encrypt_secret
from ..db import get_session
from ..dependencies import get_current_user
from ..models import User, UserSecret
from ..schemas import UserSecretRead, UserSecretWrite
from ..secrets import build_secret_env_key, build_secret_placeholder, slugify_secret_name


router = APIRouter(prefix="/api/mcp-secrets", tags=["mcp-secrets"])


def _to_secret_read(secret: UserSecret) -> UserSecretRead:
    return UserSecretRead(
        id=secret.id,
        name=secret.name,
        placeholder=build_secret_placeholder(secret.name),
        env_key=build_secret_env_key(secret.name),
        last_four=secret.last_four,
        created_at=secret.created_at,
        updated_at=secret.updated_at,
    )


@router.get("/", response_model=List[UserSecretRead])
def list_secrets(
    current_user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
):
    secrets = (
        session.query(UserSecret)
        .filter(UserSecret.user_id == current_user.id)
        .order_by(UserSecret.updated_at.desc())
        .all()
    )
    return [_to_secret_read(secret) for secret in secrets]


@router.post("/", response_model=UserSecretRead, status_code=status.HTTP_201_CREATED)
def upsert_secret(
    payload: UserSecretWrite,
    current_user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
):
    name = slugify_secret_name(payload.name)
    if not name:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Secret name is required")

    value = payload.value.strip()
    if not value:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Secret value is required")

    encrypted_value, last_four = encrypt_secret(value)

    secret = (
        session.query(UserSecret)
        .filter(UserSecret.user_id == current_user.id, UserSecret.name == name)
        .first()
    )
    if secret:
        secret.encrypted_value = encrypted_value
        secret.last_four = last_four
    else:
        secret = UserSecret(
            user_id=current_user.id,
            name=name,
            encrypted_value=encrypted_value,
            last_four=last_four,
        )
        session.add(secret)

    session.commit()
    session.refresh(secret)

    return _to_secret_read(secret)


@router.delete("/{secret_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_secret(
    secret_id: UUID,
    current_user: User = Depends(get_current_user),
    session: Session = Depends(get_session),
):
    secret = session.get(UserSecret, secret_id)
    if not secret or secret.user_id != current_user.id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Secret not found")

    session.delete(secret)
    session.commit()
