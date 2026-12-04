from datetime import date, datetime, timezone

from sqlalchemy import Boolean, Date, DateTime, Float, ForeignKey, Integer, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column, relationship

from .db import Base


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


class User(Base):
    __tablename__ = "users"
    id: Mapped[int] = mapped_column(primary_key=True)
    email: Mapped[str] = mapped_column(String(255), unique=True, index=True)
    name: Mapped[str] = mapped_column(String(255))
    role: Mapped[str] = mapped_column(String(32), default="specialist")  # admin | specialist | viewer (read only)
    password_hash: Mapped[str] = mapped_column(String(255))
    totp_secret_enc: Mapped[str | None] = mapped_column(Text, nullable=True)
    failed_logins: Mapped[int] = mapped_column(Integer, default=0)
    locked_until: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    mfa_enabled: Mapped[bool] = mapped_column(Boolean, default=False)
    must_change_password: Mapped[bool] = mapped_column(Boolean, default=False)  # temporary password set by an admin
    active: Mapped[bool] = mapped_column(Boolean, default=True)
    last_active: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class Group(Base):
    """A practice / group the provider bills under (organization NPI, Type 2)."""
    __tablename__ = "practice_groups"
    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(255))
    npi: Mapped[str] = mapped_column(String(10), default="", index=True)
    tin: Mapped[str] = mapped_column(String(32), default="")
    address: Mapped[str] = mapped_column(String(500), default="")
    state: Mapped[str] = mapped_column(String(2), default="")
    taxonomy: Mapped[str] = mapped_column(Text, default="")
    npi_verified_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    npi_check: Mapped[str | None] = mapped_column(Text, nullable=True)  # JSON: last NPPES comparison
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    providers: Mapped[list["Provider"]] = relationship(back_populates="group")


class Provider(Base):
    __tablename__ = "providers"
    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(255))
    specialty: Mapped[str] = mapped_column(String(255), default="")
    npi: Mapped[str] = mapped_column(String(10), default="", index=True)
    state: Mapped[str] = mapped_column(String(2), default="")
    email: Mapped[str] = mapped_column(String(255), default="")
    phone: Mapped[str] = mapped_column(String(64), default="")
    ssn_enc: Mapped[str | None] = mapped_column(Text, nullable=True)  # encrypted full SSN
    ssn_last4: Mapped[str] = mapped_column(String(4), default="")
    dob_enc: Mapped[str | None] = mapped_column(Text, nullable=True)  # encrypted date of birth
    caqh_id: Mapped[str] = mapped_column(String(32), default="")
    caqh_attest_due: Mapped[date | None] = mapped_column(Date, nullable=True)
    tin: Mapped[str] = mapped_column(String(32), default="")
    practice_address: Mapped[str] = mapped_column(String(500), default="")
    npi_verified_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    npi_verified_name: Mapped[str] = mapped_column(String(255), default="")
    group_id: Mapped[int | None] = mapped_column(ForeignKey("practice_groups.id", ondelete="SET NULL"), nullable=True, index=True)
    npi_check: Mapped[str | None] = mapped_column(Text, nullable=True)  # JSON: last NPPES comparison
    disclosures: Mapped[str | None] = mapped_column(Text, nullable=True)  # JSON: answers to the disclosure questions
    license_verified: Mapped[str | None] = mapped_column(Text, nullable=True)  # JSON: manual state-board check (who, when, result)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    archived_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)  # archived instead of deleted

    group: Mapped[Group | None] = relationship(back_populates="providers")
    # documents: only the ones in use. all_documents also holds archived ones (and owns them for deletes).
    documents: Mapped[list["Document"]] = relationship(
        primaryjoin="and_(Provider.id == Document.provider_id, Document.archived_at.is_(None))", viewonly=True,
        order_by="Document.id")
    all_documents: Mapped[list["Document"]] = relationship(back_populates="provider", cascade="all, delete-orphan")
    work_history: Mapped[list["WorkHistory"]] = relationship(back_populates="provider", cascade="all, delete-orphan")
    enrollments: Mapped[list["Enrollment"]] = relationship(back_populates="provider", cascade="all, delete-orphan")


class WorkHistory(Base):
    """One job, or an explained gap, in the provider's work history (month/year precision)."""
    __tablename__ = "work_history"
    id: Mapped[int] = mapped_column(primary_key=True)
    provider_id: Mapped[int] = mapped_column(ForeignKey("providers.id", ondelete="CASCADE"), index=True)
    kind: Mapped[str] = mapped_column(String(8), default="job")  # job | gap
    organization: Mapped[str] = mapped_column(String(255), default="")  # employer / practice / training program
    role: Mapped[str] = mapped_column(String(255), default="")
    location: Mapped[str] = mapped_column(String(255), default="")
    start: Mapped[date] = mapped_column(Date)
    end: Mapped[date | None] = mapped_column(Date, nullable=True)  # empty: current
    note: Mapped[str] = mapped_column(Text, default="")  # gap explanation

    provider: Mapped["Provider"] = relationship(back_populates="work_history")


class Document(Base):
    __tablename__ = "documents"
    id: Mapped[int] = mapped_column(primary_key=True)
    provider_id: Mapped[int] = mapped_column(ForeignKey("providers.id", ondelete="CASCADE"), index=True)
    doc_type: Mapped[str] = mapped_column(String(64))
    filename: Mapped[str] = mapped_column(String(255), default="")
    content_type: Mapped[str] = mapped_column(String(100), default="")
    stored_name: Mapped[str | None] = mapped_column(String(255), nullable=True)  # encrypted file on disk
    number: Mapped[str] = mapped_column(String(100), default="")
    expires_on: Mapped[date | None] = mapped_column(Date, nullable=True)
    extracted_json: Mapped[str] = mapped_column(Text, default="")
    extracted_by: Mapped[str] = mapped_column(String(64), default="")  # model name, "demo" or "manual"
    renewal_requested: Mapped[bool] = mapped_column(Boolean, default=False)
    issuer: Mapped[str] = mapped_column(String(255), default="")  # carrier, board or issuing state
    details: Mapped[str] = mapped_column(String(500), default="")  # e.g. malpractice coverage limits
    uploaded_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    archived_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    archived_by: Mapped[str] = mapped_column(String(255), default="")

    provider: Mapped[Provider] = relationship(back_populates="all_documents")


class Enrollment(Base):
    __tablename__ = "enrollments"
    # One enrollment per provider, payer and state. state "" means the provider's practice state.
    __table_args__ = (UniqueConstraint("provider_id", "payer", "state", name="uq_provider_payer_state"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    provider_id: Mapped[int] = mapped_column(ForeignKey("providers.id", ondelete="CASCADE"), index=True)
    payer: Mapped[int] = mapped_column(Integer)  # index into payers.PAYERS
    state: Mapped[str] = mapped_column(String(2), default="")  # extra state enrollment (e.g. Medicare VA); "" = practice state
    stage: Mapped[int] = mapped_column(Integer, default=0)  # index into payers.STAGES
    caqh_authorized: Mapped[bool] = mapped_column(Boolean, default=False)  # kept in step with caqh_status == "authorized"
    caqh_status: Mapped[str] = mapped_column(String(20), default="not_authorized")  # not_authorized | requested | authorized | unconfirmed
    submitted_on: Mapped[date | None] = mapped_column(Date, nullable=True)
    last_checked: Mapped[date | None] = mapped_column(Date, nullable=True)
    payer_provider_id: Mapped[str] = mapped_column(String(64), default="")
    effective_on: Mapped[date | None] = mapped_column(Date, nullable=True)
    denied: Mapped[bool] = mapped_column(Boolean, default=False)
    payer_status: Mapped[str] = mapped_column(String(20), default="")  # see payers.PAYER_STATUS
    submission_ref: Mapped[str] = mapped_column(String(120), default="")  # confirmation / tracking number from the payer
    retry_on: Mapped[date | None] = mapped_column(Date, nullable=True)  # panel closed: when to ask again
    recred_due: Mapped[date | None] = mapped_column(Date, nullable=True)  # next re-credentialing / revalidation
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, onupdate=utcnow)

    provider: Mapped[Provider] = relationship(back_populates="enrollments")
    events: Mapped[list["EnrollmentEvent"]] = relationship(
        back_populates="enrollment", cascade="all, delete-orphan", order_by="EnrollmentEvent.id"
    )
    followups: Mapped[list["FollowUp"]] = relationship(back_populates="enrollment", cascade="all, delete-orphan")


class EnrollmentEvent(Base):
    __tablename__ = "enrollment_events"
    id: Mapped[int] = mapped_column(primary_key=True)
    enrollment_id: Mapped[int] = mapped_column(ForeignKey("enrollments.id", ondelete="CASCADE"), index=True)
    text: Mapped[str] = mapped_column(Text)
    who: Mapped[str] = mapped_column(String(255), default="System")
    at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    enrollment: Mapped[Enrollment] = relationship(back_populates="events")


class FollowUp(Base):
    __tablename__ = "followups"
    id: Mapped[int] = mapped_column(primary_key=True)
    enrollment_id: Mapped[int] = mapped_column(ForeignKey("enrollments.id", ondelete="CASCADE"), index=True)
    # pending (draft) | approved_manual (approved, to send by hand) | sent (emailed) | sent_manual | discarded
    status: Mapped[str] = mapped_column(String(16), default="pending")
    last_error: Mapped[str] = mapped_column(Text, default="")
    sent_to: Mapped[str] = mapped_column(String(500), default="")
    text: Mapped[str] = mapped_column(Text)
    drafted_by: Mapped[str] = mapped_column(String(64), default="")
    decided_by: Mapped[str] = mapped_column(String(255), default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    decided_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    enrollment: Mapped[Enrollment] = relationship(back_populates="followups")


class Activity(Base):
    __tablename__ = "activity"
    id: Mapped[int] = mapped_column(primary_key=True)
    at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, index=True)
    who: Mapped[str] = mapped_column(String(255))
    what: Mapped[str] = mapped_column(Text)
    link: Mapped[str] = mapped_column(String(255), default="")


class AuditLog(Base):
    __tablename__ = "audit_log"
    id: Mapped[int] = mapped_column(primary_key=True)
    at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, index=True)
    who: Mapped[str] = mapped_column(String(255))
    action: Mapped[str] = mapped_column(Text)
    ip: Mapped[str] = mapped_column(String(64), default="")


class AIUsage(Base):
    __tablename__ = "ai_usage"
    id: Mapped[int] = mapped_column(primary_key=True)
    at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, index=True)
    model: Mapped[str] = mapped_column(String(64))
    purpose: Mapped[str] = mapped_column(String(64))
    input_tokens: Mapped[int] = mapped_column(Integer, default=0)
    output_tokens: Mapped[int] = mapped_column(Integer, default=0)
    cost_usd: Mapped[float] = mapped_column(Float, default=0.0)


class AppSetting(Base):
    __tablename__ = "app_settings"
    key: Mapped[str] = mapped_column(String(64), primary_key=True)
    value: Mapped[str] = mapped_column(Text)


class Task(Base):
    """A piece of work for a team member: added by hand or from the dashboard queue."""
    __tablename__ = "tasks"
    id: Mapped[int] = mapped_column(primary_key=True)
    title: Mapped[str] = mapped_column(String(255))
    note: Mapped[str] = mapped_column(Text, default="")
    link: Mapped[str] = mapped_column(String(255), default="")  # page in the app to open
    provider_id: Mapped[int | None] = mapped_column(ForeignKey("providers.id", ondelete="SET NULL"), nullable=True, index=True)
    assignee_id: Mapped[int | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True)
    due_on: Mapped[date | None] = mapped_column(Date, nullable=True)
    status: Mapped[str] = mapped_column(String(12), default="open")  # open | done
    source_key: Mapped[str] = mapped_column(String(160), default="", index=True)  # dashboard item it came from, to avoid doubles
    created_by: Mapped[str] = mapped_column(String(255), default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    done_by: Mapped[str] = mapped_column(String(255), default="")
    done_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    provider: Mapped[Provider | None] = relationship()
    assignee: Mapped[User | None] = relationship()
