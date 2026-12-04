"""Provider-level access.

Two modes, set by an admin in Settings (no code change):
  all       Everyone signed in works on every provider (how CredFlow worked before; the default, so nobody loses access).
  assigned  Specialists and viewers only see providers assigned to them. Super admins and managers see all.

How it is enforced: when a restricted person is signed in, their database session gets a filter that SQLAlchemy adds to
every query for providers and for records that belong to a provider (documents, enrollments, licenses, tasks ...).
A provider that is not assigned simply does not exist for that request, so a hidden provider answers 404 everywhere,
including lookups by document, license or enrollment id. Background jobs and the public upload link use their own
sessions and are not affected.
"""
from sqlalchemy import event, or_, select
from sqlalchemy.orm import Session, with_loader_criteria

from .models import (Document, Education, Enrollment, FollowUp, InboundEmail, License, Location, Provider, ProviderAssignment,
                     ProviderContact, ProviderLink, Task, User, WorkHistory)

MODES = ("all", "assigned")
ROLES = ("admin", "manager", "specialist", "viewer")
ROLE_LABELS = {"admin": "Super admin", "manager": "Manager", "specialist": "Credentialing specialist", "viewer": "View only"}
SEE_ALL_ROLES = ("admin", "manager")
_KEY = "credflow_scope"  # session.info key: tuple of provider ids the signed-in person may see


def mode(db: Session) -> str:
    from .services import get_setting
    m = get_setting(db, "provider_access")
    return m if m in MODES else "all"


def restricted(db: Session, user: User) -> bool:
    return mode(db) == "assigned" and user.role not in SEE_ALL_ROLES


def assigned_ids(db: Session, user_id: int) -> list[int]:
    return list(db.scalars(select(ProviderAssignment.provider_id).where(ProviderAssignment.user_id == user_id)))


def apply(db: Session, user: User) -> None:
    """Called once per request after sign-in is checked."""
    if restricted(db, user):
        db.info[_KEY] = tuple(assigned_ids(db, user.id))
    else:
        db.info.pop(_KEY, None)


def scope(db: Session) -> tuple[int, ...] | None:
    """Provider ids this request may see, or None for all."""
    return db.info.get(_KEY)


def can_see(db: Session, pid: int | None) -> bool:
    s = scope(db)
    return s is None or pid in s


@event.listens_for(Session, "do_orm_execute")
def _add_scope(state) -> None:
    ids = state.session.info.get(_KEY)
    if ids is None or not state.is_select:
        return
    ids = list(ids)
    by_provider = [Document, Enrollment, License, Location, WorkHistory, ProviderLink, Education, ProviderContact]
    opts = [with_loader_criteria(Provider, lambda cls: cls.id.in_(ids), include_aliases=True)]
    opts += [with_loader_criteria(m, lambda cls: cls.provider_id.in_(ids), include_aliases=True) for m in by_provider]
    # Tasks and inbox emails can exist without a provider; those stay visible.
    opts += [with_loader_criteria(m, lambda cls: or_(cls.provider_id.is_(None), cls.provider_id.in_(ids)), include_aliases=True)
             for m in (Task, InboundEmail)]
    opts.append(with_loader_criteria(FollowUp, lambda cls: cls.enrollment_id.in_(
        select(Enrollment.id).where(Enrollment.provider_id.in_(ids)).scalar_subquery()), include_aliases=True))
    state.statement = state.statement.options(*opts)


def allow(db: Session, pid: int) -> None:
    """Add one provider to this request's scope (after assigning a new provider to its creator)."""
    s = scope(db)
    if s is not None and pid not in s:
        db.info[_KEY] = (*s, pid)


_LINK_RE = __import__("re").compile(r"^/(?:providers|enrollments)/(\d+)")


def link_visible(db: Session, link: str | None) -> bool:
    """Activity rows only carry a link; hide the ones about a provider this person may not see."""
    s = scope(db)
    if s is None or not link:
        return True
    m = _LINK_RE.match(link)
    return not m or int(m.group(1)) in s
