from contextlib import contextmanager

from sqlalchemy import create_engine
from sqlalchemy.orm import DeclarativeBase, sessionmaker

from .config import settings

_is_sqlite = settings.database_url.startswith("sqlite")
engine = create_engine(
    settings.database_url,
    connect_args={"check_same_thread": False} if _is_sqlite else {},
    pool_pre_ping=True,
)
SessionLocal = sessionmaker(bind=engine, expire_on_commit=False)


class Base(DeclarativeBase):
    pass


@contextmanager
def startup_lock():
    """PostgreSQL advisory lock around first-start work, so parallel instances do it one at a time."""
    if _is_sqlite:
        yield
        return
    from sqlalchemy import text
    with engine.connect() as conn:
        conn.execute(text("SELECT pg_advisory_lock(424242)"))
        try:
            yield
        finally:
            conn.execute(text("SELECT pg_advisory_unlock(424242)"))
            conn.commit()


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


# Columns added after the first release. create_all() makes new tables but never changes old ones.
NEW_COLUMNS = {
    "providers": {
        "group_id": "INTEGER REFERENCES practice_groups(id) ON DELETE SET NULL",
        "npi_check": "TEXT",
        "disclosures": "TEXT",
        "license_verified": "TEXT",
        "archived_at": "TIMESTAMP WITH TIME ZONE",
        "suffix": "VARCHAR(40) DEFAULT '' NOT NULL",
        "fax": "VARCHAR(64) DEFAULT '' NOT NULL",
    },
    "licenses": {"issuer": "VARCHAR(255) DEFAULT '' NOT NULL", "specialty": "VARCHAR(255) DEFAULT '' NOT NULL"},
    "locations": {"fax": "VARCHAR(64) DEFAULT '' NOT NULL"},
    "users": {"failed_logins": "INTEGER DEFAULT 0 NOT NULL", "locked_until": "TIMESTAMP WITH TIME ZONE",
              "must_change_password": "BOOLEAN DEFAULT FALSE NOT NULL"},
    "followups": {"last_error": "TEXT DEFAULT '' NOT NULL", "sent_to": "VARCHAR(500) DEFAULT '' NOT NULL"},
    "enrollments": {"retry_on": "DATE", "state": "VARCHAR(2) DEFAULT '' NOT NULL", "caqh_status": "VARCHAR(20) DEFAULT 'not_authorized' NOT NULL", 
        "recred_due": "DATE", "payer_status": "VARCHAR(20) DEFAULT '' NOT NULL", "submission_ref": "VARCHAR(120) DEFAULT '' NOT NULL",
        "signature_sent_on": "DATE", "signature_received_on": "DATE", "location_id": "INTEGER",
    },
    "documents": {
        "archived_at": "TIMESTAMP WITH TIME ZONE",
        "archived_by": "VARCHAR(255) DEFAULT '' NOT NULL",
        "issuer": "VARCHAR(255) DEFAULT '' NOT NULL",
        "details": "VARCHAR(500) DEFAULT '' NOT NULL",
        "replaces_id": "INTEGER", "sha256": "VARCHAR(64) DEFAULT '' NOT NULL",
    },
}


def migrate() -> None:
    from sqlalchemy import inspect, text
    insp = inspect(engine)
    with engine.begin() as conn:
        for table, cols in NEW_COLUMNS.items():
            if not insp.has_table(table):
                continue
            have = {c["name"] for c in insp.get_columns(table)}
            for name, ddl in cols.items():
                if name not in have:
                    conn.execute(text(f"ALTER TABLE {table} ADD COLUMN {name} {ddl}"))
                    if (table, name) == ("enrollments", "caqh_status"):
                        # Before this column, choosing a commercial payer marked it "authorized" without anyone checking.
                        # Keep "authorized" only where a person clicked Mark authorized; the rest need confirming.
                        conn.execute(text("""UPDATE enrollments SET caqh_status = CASE
                            WHEN EXISTS (SELECT 1 FROM enrollment_events ev WHERE ev.enrollment_id = enrollments.id
                                         AND ev.text LIKE '%authorized to view CAQH%') THEN 'authorized'
                            WHEN caqh_authorized THEN 'unconfirmed' ELSE 'not_authorized' END"""))
                        conn.execute(text("UPDATE enrollments SET caqh_authorized = (caqh_status = 'authorized')"))
                    if (table, name) == ("enrollments", "payer_status"):
                        # Denials used to go back to "Not started" with a flag. They have their own stage now.
                        conn.execute(text("UPDATE enrollments SET stage = 8 WHERE denied AND stage = 0"))
        # Enrollments are unique per provider, payer AND state now (Medicare MD and Medicare VA for one provider).
        if insp.has_table("enrollments") and not _is_sqlite:
            names = {u["name"] for u in insp.get_unique_constraints("enrollments")}
            if "uq_provider_payer" in names:
                conn.execute(text("ALTER TABLE enrollments DROP CONSTRAINT uq_provider_payer"))
            if "uq_provider_payer_state" not in names:
                conn.execute(text("ALTER TABLE enrollments ADD CONSTRAINT uq_provider_payer_state UNIQUE (provider_id, payer, state)"))
        # Groups can list several taxonomies (multi-specialty), so the column holds more than 255 characters.
        if insp.has_table("practice_groups") and not _is_sqlite:
            col = next((c for c in insp.get_columns("practice_groups") if c["name"] == "taxonomy"), None)
            if col is not None and getattr(col["type"], "length", None):
                conn.execute(text("ALTER TABLE practice_groups ALTER COLUMN taxonomy TYPE TEXT"))
