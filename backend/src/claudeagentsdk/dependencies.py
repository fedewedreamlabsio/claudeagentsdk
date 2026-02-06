from typing import Optional

from fastapi import Depends, Header, HTTPException, status
from sqlalchemy.orm import Session

from .clerk import verify_clerk_token
from .db import get_session
from .internal_auth import verify_admin_token
from .models import User


def _extract_bearer_token(authorization: Optional[str]) -> str:
    if not authorization:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Missing authorization header")

    scheme, _, credentials = authorization.partition(" ")
    if scheme.lower() != "bearer" or not credentials:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid authorization header")

    return credentials


def get_current_user(
    authorization: Optional[str] = Header(default=None, alias="Authorization"),
    session: Session = Depends(get_session),
) -> User:
    token = _extract_bearer_token(authorization)
    identity = verify_clerk_token(token)

    user = session.query(User).filter(User.clerk_user_id == identity.user_id).first()
    if user:
        return user

    email = (identity.email or f"{identity.user_id}@clerk.local").lower()
    existing = session.query(User).filter(User.email == email).first()
    if existing:
        existing.clerk_user_id = identity.user_id
        session.add(existing)
        session.commit()
        session.refresh(existing)
        return existing

    user = User(email=email, clerk_user_id=identity.user_id, hashed_password="")
    session.add(user)
    session.commit()
    session.refresh(user)
    return user


def get_current_user_or_admin(
    authorization: Optional[str] = Header(default=None, alias="Authorization"),
    admin_token: Optional[str] = Depends(verify_admin_token),
    session: Session = Depends(get_session),
) -> User:
    if admin_token:
        user = session.query(User).first()
        if not user:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="No user found")
        return user
    return get_current_user(authorization=authorization, session=session)
