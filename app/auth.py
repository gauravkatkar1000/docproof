"""One shared admin password. Enough for a demo; not a user account system."""
import secrets
from typing import Annotated

from fastapi import Depends, Header, HTTPException, Request

from app.config import Settings, get_settings
from app.limits import Caps, Limiter, client_id, get_limiter

# The second cap holds even if someone fakes a new address for every guess
PASSWORD_CAPS = Caps(per_day=10, total_per_minute=10)


def is_admin(
    request: Request,
    settings: Annotated[Settings, Depends(get_settings)],
    limiter: Annotated[Limiter, Depends(get_limiter)],
    x_admin_password: Annotated[str | None, Header()] = None,
) -> bool:
    if x_admin_password is None:
        return False
    expected = settings.admin_password
    # compare_digest takes the same time however much of the guess is right
    correct = bool(expected) and secrets.compare_digest(x_admin_password.encode(), expected.encode())
    # Only wrong guesses are counted
    if limiter.attempt("bad_password", client_id(request), PASSWORD_CAPS, lambda: not correct):
        raise HTTPException(429, "Too many wrong passwords. Try again later.")
    if not correct:
        raise HTTPException(401, "Wrong admin password.")
    return True


def require_admin(admin: Annotated[bool, Depends(is_admin)]) -> None:
    if not admin:
        raise HTTPException(401, "This needs the admin password.")
