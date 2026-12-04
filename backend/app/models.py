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
    role: Mapped[str] = mapped_column(String(32), default="specialist")  # admin (super admin) | manager | specialist | viewer (read only)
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
    suffix: Mapped[str] = mapped_column(String(40), default="")  # professional suffix, e.g. MD, DO, NP
    specialty: Mapped[str] = mapped_column(String(255), default="")
    npi: Mapped[str] = mapped_column(String(10), default="", index=True)
    state: Mapped[str] = mapped_column(String(2), default="")
    email: Mapped[str] = mapped_column(String(255), default="")
    phone: Mapped[str] = mapped_column(String(64), default="")
    fax: Mapped[str] = mapped_column(String(64), default="")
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
    licenses: Mapped[list["License"]] = relationship(cascade="all, delete-orphan", order_by="License.id")
    locations: Mapped[list["Location"]] = relationship(cascade="all, delete-orphan", order_by="Location.id")
    enrollments: Mapped[list["Enrollment"]] = relationship(back_populates="provider", cascade="all, delete-orphan")
    education: Mapped[list["Education"]] = relationship(cascade="all, delete-orphan", order_by="Education.id")
    contacts: Mapped[list["ProviderContact"]] = relationship(cascade="all, delete-orphan", order_by="ProviderContact.id")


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
    replaces_id: Mapped[int | None] = mapped_column(Integer, nullable=True)  # the older version this one replaced
    sha256: Mapped[str] = mapped_column(String(64), default="", index=True)  # to spot the same file uploaded twice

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
    submission_ref: Mapped[str] = mapped_column(String(120), default="")
    signature_sent_on: Mapped[date | None] = mapped_column(Date, nullable=True)
    signature_received_on: Mapped[date | None] = mapped_column(Date, nullable=True)
    location_id: Mapped[int | None] = mapped_column(Integer, nullable=True)  # practice location this enrollment is for  # confirmation / tracking number from the payer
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


class License(Base):
    """One license or registration. A provider can hold several (one per state, plus CDS and DEA)."""
    __tablename__ = "licenses"
    id: Mapped[int] = mapped_column(primary_key=True)
    provider_id: Mapped[int] = mapped_column(ForeignKey("providers.id", ondelete="CASCADE"), index=True)
    kind: Mapped[str] = mapped_column(String(40), default="State license")  # see payers.LICENSE_KINDS
    state: Mapped[str] = mapped_column(String(2), default="")
    number: Mapped[str] = mapped_column(String(100), default="")
    issued_on: Mapped[date | None] = mapped_column(Date, nullable=True)
    expires_on: Mapped[date | None] = mapped_column(Date, nullable=True)
    status: Mapped[str] = mapped_column(String(20), default="active")  # active | pending | expired | inactive
    is_primary: Mapped[bool] = mapped_column(Boolean, default=False)
    document_id: Mapped[int | None] = mapped_column(ForeignKey("documents.id", ondelete="SET NULL"), nullable=True)
    verified_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    verified_by: Mapped[str] = mapped_column(String(255), default="")
    verify_note: Mapped[str] = mapped_column(String(500), default="")  # where it was checked, e.g. state board website
    source: Mapped[str] = mapped_column(String(40), default="manual")  # manual | document
    issuer: Mapped[str] = mapped_column(String(255), default="")  # certifying board for a board certification
    specialty: Mapped[str] = mapped_column(String(255), default="")  # board certification specialty
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class Location(Base):
    """A place the provider sees patients (or the mailing / billing address)."""
    __tablename__ = "locations"
    id: Mapped[int] = mapped_column(primary_key=True)
    provider_id: Mapped[int] = mapped_column(ForeignKey("providers.id", ondelete="CASCADE"), index=True)
    name: Mapped[str] = mapped_column(String(255), default="")
    kind: Mapped[str] = mapped_column(String(20), default="practice")  # practice | mailing | billing
    address: Mapped[str] = mapped_column(String(500), default="")
    state: Mapped[str] = mapped_column(String(2), default="")
    phone: Mapped[str] = mapped_column(String(64), default="")
    fax: Mapped[str] = mapped_column(String(64), default="")
    is_primary: Mapped[bool] = mapped_column(Boolean, default=False)
    accepting_new: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class PlaybookEdit(Base):
    """Changes an admin made to a payer playbook (state "" = all states). Overrides the built-in text."""
    __tablename__ = "playbook_edits"
    __table_args__ = (UniqueConstraint("payer", "state", name="uq_playbook_payer_state"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    payer: Mapped[int] = mapped_column(Integer)
    state: Mapped[str] = mapped_column(String(2), default="")
    data: Mapped[str] = mapped_column(Text, default="{}")  # JSON of the changed fields
    source: Mapped[str] = mapped_column(String(500), default="")  # where the information came from (URL, phone call)
    verified_on: Mapped[date | None] = mapped_column(Date, nullable=True)
    verified_by: Mapped[str] = mapped_column(String(255), default="")
    updated_by: Mapped[str] = mapped_column(String(255), default="")
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, onupdate=utcnow)


class JobRun(Base):
    """One run of a scheduled job. run_key is unique so the same day's job cannot run twice."""
    __tablename__ = "job_runs"
    id: Mapped[int] = mapped_column(primary_key=True)
    job: Mapped[str] = mapped_column(String(40), index=True)
    run_key: Mapped[str] = mapped_column(String(80), unique=True)
    status: Mapped[str] = mapped_column(String(12), default="running")  # running | ok | failed
    attempts: Mapped[int] = mapped_column(Integer, default=0)
    started_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    summary: Mapped[str] = mapped_column(Text, default="")
    error: Mapped[str] = mapped_column(Text, default="")
    started_by: Mapped[str] = mapped_column(String(255), default="Schedule")


class ProviderLink(Base):
    """A private link a provider uses to upload documents and answer questions, without an account."""
    __tablename__ = "provider_links"
    id: Mapped[int] = mapped_column(primary_key=True)
    provider_id: Mapped[int] = mapped_column(ForeignKey("providers.id", ondelete="CASCADE"), index=True)
    token_hash: Mapped[str] = mapped_column(String(64), unique=True)
    request: Mapped[str] = mapped_column(Text, default="{}")  # JSON: {"docs": [...], "questions": [...], "message": ""}
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    created_by: Mapped[str] = mapped_column(String(255), default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    last_used_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    uploads: Mapped[int] = mapped_column(Integer, default=0)
    answered_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    sent_to: Mapped[str] = mapped_column(String(255), default="")

    provider: Mapped[Provider] = relationship()


class InboundEmail(Base):
    """A payer email read from the team inbox, with what the app thinks it means. A person confirms every change."""
    __tablename__ = "inbound_emails"
    id: Mapped[int] = mapped_column(primary_key=True)
    message_id: Mapped[str] = mapped_column(String(255), unique=True)
    from_addr: Mapped[str] = mapped_column(String(255), default="")
    subject: Mapped[str] = mapped_column(String(500), default="")
    received_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    body: Mapped[str] = mapped_column(Text, default="")
    provider_id: Mapped[int | None] = mapped_column(ForeignKey("providers.id", ondelete="SET NULL"), nullable=True, index=True)
    enrollment_id: Mapped[int | None] = mapped_column(ForeignKey("enrollments.id", ondelete="SET NULL"), nullable=True)
    kind: Mapped[str] = mapped_column(String(20), default="other")  # approval | rejection | info_request | received | other
    extracted: Mapped[str] = mapped_column(Text, default="{}")  # JSON: reference, payer_provider_id, effective_date, reason
    confidence: Mapped[str] = mapped_column(String(10), default="low")  # high | medium | low (how sure the match is)
    match_note: Mapped[str] = mapped_column(String(500), default="")
    status: Mapped[str] = mapped_column(String(12), default="new")  # new | applied | dismissed
    decided_by: Mapped[str] = mapped_column(String(255), default="")
    decided_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    provider: Mapped[Provider | None] = relationship()
    enrollment: Mapped["Enrollment | None"] = relationship()


class ExtensionToken(Base):
    """Key that lets the Chrome extension read fill-in data for one team member. Only the hash is stored."""
    __tablename__ = "extension_tokens"
    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    token_hash: Mapped[str] = mapped_column(String(64), unique=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    last_used_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    user: Mapped[User] = relationship()


class Education(Base):
    """School, internship, residency or fellowship."""
    __tablename__ = "education"
    id: Mapped[int] = mapped_column(primary_key=True)
    provider_id: Mapped[int] = mapped_column(ForeignKey("providers.id", ondelete="CASCADE"), index=True)
    kind: Mapped[str] = mapped_column(String(30), default="Medical school")  # see records.EDUCATION_KINDS
    institution: Mapped[str] = mapped_column(String(255), default="")
    program: Mapped[str] = mapped_column(String(255), default="")  # degree or specialty of the program
    city: Mapped[str] = mapped_column(String(120), default="")
    state: Mapped[str] = mapped_column(String(40), default="")  # US state or country
    start: Mapped[date | None] = mapped_column(Date, nullable=True)
    end: Mapped[date | None] = mapped_column(Date, nullable=True)
    completed: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class ProviderContact(Base):
    """Professional reference, practice contact or the person who handles credentialing for the provider."""
    __tablename__ = "provider_contacts"
    id: Mapped[int] = mapped_column(primary_key=True)
    provider_id: Mapped[int] = mapped_column(ForeignKey("providers.id", ondelete="CASCADE"), index=True)
    kind: Mapped[str] = mapped_column(String(20), default="reference")  # reference | practice | credentialing
    name: Mapped[str] = mapped_column(String(255), default="")
    title: Mapped[str] = mapped_column(String(255), default="")
    organization: Mapped[str] = mapped_column(String(255), default="")
    phone: Mapped[str] = mapped_column(String(64), default="")
    fax: Mapped[str] = mapped_column(String(64), default="")
    email: Mapped[str] = mapped_column(String(255), default="")
    address: Mapped[str] = mapped_column(String(500), default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class ProviderAssignment(Base):
    """Which providers a team member may work on when access is set to "Assigned providers only"."""
    __tablename__ = "provider_assignments"
    __table_args__ = (UniqueConstraint("user_id", "provider_id", name="uq_assignment"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    provider_id: Mapped[int] = mapped_column(ForeignKey("providers.id", ondelete="CASCADE"), index=True)
    assigned_by: Mapped[str] = mapped_column(String(255), default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class ExtSession(Base):
    """A short sign-in for the Chrome extension. Only the hash of the token is kept."""
    __tablename__ = "ext_sessions"
    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    token_hash: Mapped[str] = mapped_column(String(64), unique=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    last_used_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    ip: Mapped[str] = mapped_column(String(64), default="")
    agent: Mapped[str] = mapped_column(String(255), default="")

    user: Mapped[User] = relationship()


class Portal(Base):
    """A website the extension may help with. Real portals stay off until terms and the adapter are checked."""
    __tablename__ = "portals"
    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(255))
    domain: Mapped[str] = mapped_column(String(255), default="")  # verified host, e.g. portal.example.com; blank = not set
    adapter: Mapped[str] = mapped_column(String(40), default="generic")  # adapter id in the extension
    adapter_version: Mapped[str] = mapped_column(String(20), default="")
    automation: Mapped[str] = mapped_column(String(20), default="not_reviewed")  # not_reviewed | allowed | restricted | prohibited
    supported_fields: Mapped[str] = mapped_column(Text, default="[]")  # JSON list of profile field keys
    attach_allowed: Mapped[bool] = mapped_column(Boolean, default=False)  # document attach (stays off by default)
    enabled: Mapped[bool] = mapped_column(Boolean, default=False)
    is_mock: Mapped[bool] = mapped_column(Boolean, default=False)  # synthetic test pages
    test_status: Mapped[str] = mapped_column(String(20), default="untested")  # untested | passing | failing
    last_tested_on: Mapped[date | None] = mapped_column(Date, nullable=True)
    notes: Mapped[str] = mapped_column(Text, default="")
    updated_by: Mapped[str] = mapped_column(String(255), default="")
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, onupdate=utcnow)


class FieldMapping(Base):
    """A person said: on this portal page, this form field holds this profile field. Never stores provider values."""
    __tablename__ = "field_mappings"
    id: Mapped[int] = mapped_column(primary_key=True)
    portal_id: Mapped[int] = mapped_column(ForeignKey("portals.id", ondelete="CASCADE"), index=True)
    page: Mapped[str] = mapped_column(String(255), default="")  # page path, e.g. /enroll/step-2
    field_id: Mapped[str] = mapped_column(String(255))  # the field's name or id on the page
    field_label: Mapped[str] = mapped_column(String(500), default="")  # label when it was mapped; a change marks it for review
    profile_field: Mapped[str] = mapped_column(String(60))
    version: Mapped[int] = mapped_column(Integer, default=1)
    status: Mapped[str] = mapped_column(String(20), default="proposed")  # proposed | approved | disabled | needs_review
    created_by: Mapped[str] = mapped_column(String(255), default="")
    approved_by: Mapped[str] = mapped_column(String(255), default="")
    approved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    last_success_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    note: Mapped[str] = mapped_column(String(500), default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    portal: Mapped[Portal] = relationship()
