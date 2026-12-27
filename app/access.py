"""Who may change a project. There are no accounts.

Creating a project returns a random key that the browser keeps. Only its hash is stored.
A project without one (the demo) can be changed by the admin only, and only the admin deletes.
"""
import hashlib
import secrets
from dataclasses import dataclass
from typing import Annotated

from fastapi import Depends, Header, HTTPException, Request

from app.auth import is_admin
from app.config import Settings, get_settings
from app.limits import Caps, Limiter, client_id, get_limiter

MAX_KEYS = 50


def hash_key(key: str) -> str:
    return hashlib.sha256(key.encode()).hexdigest()


def visitor_id(header: str | None) -> str | None:
    """The browser's random id, hashed. Too short to be random means it is ignored."""
    return hash_key(header) if header and len(header) >= 20 else None


def new_key() -> str:
    return secrets.token_urlsafe(32)


@dataclass
class Caller:
    admin: bool
    keys: list[str]
    client: str
    settings: Settings
    limiter: Limiter

    def require_owner(self, collection_id: int, knowledge) -> None:
        if self.admin:
            return
        owner = knowledge.owner_key(collection_id)
        # 403, not 401: the screen takes 401 to mean the admin password changed
        if not owner or not any(secrets.compare_digest(hash_key(k), owner) for k in self.keys):
            raise HTTPException(403, "Only the browser that created this project can change it.")

    def spend(self, kind: str, per_day: int, message: str, record: bool = True) -> None:
        """One shared daily allowance for all visitors; the admin isn't counted.

        record=False only checks, for work that should count once it has succeeded.
        """
        if not self.admin and self.limiter.attempt(kind, self.client, Caps(total_per_day=per_day), lambda: record):
            raise HTTPException(403, message)


def get_caller(
    request: Request,
    admin: Annotated[bool, Depends(is_admin)],
    settings: Annotated[Settings, Depends(get_settings)],
    limiter: Annotated[Limiter, Depends(get_limiter)],
    x_project_keys: Annotated[str | None, Header()] = None,
) -> Caller:
    keys = [k for k in (x_project_keys or "").split(",") if k][-MAX_KEYS:]
    return Caller(admin, keys, client_id(request), settings, limiter)
