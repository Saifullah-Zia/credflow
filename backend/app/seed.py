"""First-start setup: the admin user and (optionally) the 5 sample providers from the prototype.

Run by hand to reset sample data:  python -m app.seed --reset
"""
import secrets
import sys
from datetime import date, timedelta

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .config import settings
from .db import Base, SessionLocal, engine, migrate, startup_lock
from .models import Activity, Document, Enrollment, EnrollmentEvent, FollowUp, Provider, User
from .payers import PAYERS, PLAYBOOKS
from .security import encrypt_str, hash_password
from .services import ai, followup_info

SAMPLE = [
    ("Dr. Sara Malik", "Internal Medicine", "1234567890", "TX", "sara.malik@example.com", "(555) 201-1001", "123454821", "03/14/1984", "14820391", (21, 400, 900, 200, 80)),
    ("Dr. James Ortiz", "Psychiatry", "1987654321", "FL", "james.ortiz@example.com", "(555) 201-1002", "123457314", "09/02/1979", "15533207", (300, 45, 700, 150, 34)),
    ("Dr. Emily Chen", "Family Medicine", "1478523690", "CA", "emily.chen@example.com", "(555) 201-1003", "123452290", "11/21/1988", "16610458", (500, 600, 1000, 52, 100)),
    ("Dr. Ahmed Raza", "Cardiology", "1592634870", "NY", "ahmed.raza@example.com", "(555) 201-1004", "123456105", "01/30/1975", "13399120", (250, 18, 365, 320, 60)),
    ("Dr. Lisa Park", "Pediatrics", "1357924680", "IL", "lisa.park@example.com", "(555) 201-1005", "123459047", "06/08/1986", "17045562", (700, 500, 1500, 90, 110)),
]
STAGE_SEED = [[5, 3, 4, 1, 0, 3, 2, 0, 0, 1], [3, 2, 1, 4, 3, 0, 0, 1, 0, 0], [1, 1, 0, 3, 5, 4, 0, 0, 2, 0],
              [3, 5, 3, 2, 1, 0, 1, 0, 0, 0], [5, 5, 3, 4, 1, 0, 0, 0, 0, 0]]


def seed_sample(db: Session) -> None:
    today = date.today()
    for i, (name, spec, npi, st, email, phone, ssn, dob, caqh, exp) in enumerate(SAMPLE):
        lic, dea, board, coi, caqh_days = exp
        p = Provider(name=name, specialty=spec, npi=npi, state=st, email=email, phone=phone, ssn_enc=encrypt_str(ssn), ssn_last4=ssn[-4:],
                     dob_enc=encrypt_str(dob), caqh_id=caqh, caqh_attest_due=today + timedelta(days=caqh_days))
        db.add(p)
        db.flush()
        docs = [("CV", "CV.pdf", "", None), ("State medical license", f"License_{st}.pdf", f"{st}-M{10000 + lic * 7}", lic),
                ("DEA certificate", "DEA.pdf", f"F{1000000 + dea * 13}", dea), ("Board certification", "Board_cert.pdf", f"ABMS-{2000 + board}", board),
                ("Malpractice COI", "COI.pdf", f"POL-{50000 + coi}", coi), ("CAQH attestation", "CAQH.pdf", "", caqh_days)]
        for t, f, no, d in docs:
            db.add(Document(provider_id=p.id, doc_type=t, filename=f"{f} (sample: no file)", number=no,
                            expires_on=today + timedelta(days=d) if d is not None else None, extracted_by="sample"))
        for j in range(10):  # demo data: the original 10 national payers
            s = STAGE_SEED[i][j]
            e = Enrollment(provider_id=p.id, payer=j, stage=s,
                           caqh_status="authorized" if PLAYBOOKS[j]["type"] == "Commercial" and (i + j) % 4 != 0 else "not_authorized",
                           submitted_on=today - timedelta(days=12 + (i * 7 + j * 11) % 55) if s >= 3 else None,
                           payer_provider_id=f"PRV-{40000 + i * 100 + j}" if s == 5 else "",
                           effective_on=today - timedelta(days=30 + j) if s == 5 else None)
            db.add(e)
            db.flush()
            if s:
                db.add(EnrollmentEvent(enrollment_id=e.id, text="Imported from existing tracker"))
            if s == 4:
                db.add(FollowUp(enrollment_id=e.id, drafted_by="template", text=ai.template_followup(followup_info(db, p, e))))
    db.add(Activity(who="System", what="Sample data loaded"))


def init_db() -> None:
    with startup_lock():  # two app instances starting together must not migrate at the same time
        _init_db()


def _init_db() -> None:
    Base.metadata.create_all(engine)
    migrate()
    with SessionLocal() as db:
        if not db.scalar(select(func.count()).select_from(User)):
            if settings.production and (not settings.admin_password or len(settings.admin_password) < 12
                                        or settings.admin_email.endswith("@yourcompany.com")):
                raise RuntimeError("First production start: set ADMIN_EMAIL and a strong one-time ADMIN_PASSWORD (12+ characters). "
                                   "The admin must change it at first sign-in. Remove ADMIN_PASSWORD afterwards.")
            first = settings.admin_password or secrets.token_urlsafe(12)
            db.add(User(email=settings.admin_email.lower(), name="Admin", role="admin", password_hash=hash_password(first),
                        must_change_password=True))
            if settings.production:
                print(f"\n  Created super admin {settings.admin_email} with the ADMIN_PASSWORD you set. Change it at first sign-in.\n")
            else:
                print(f"\n  Created admin login: {settings.admin_email} / {first}\n  You will be asked to choose your own password at first sign-in.\n")
        if settings.seed_sample_data and not db.scalar(select(func.count()).select_from(Provider)):
            seed_sample(db)
        db.commit()
        from .records import backfill
        backfill(db)
        from .routers.extension import seed_portals
        seed_portals(db)


if __name__ == "__main__":
    if "--reset" in sys.argv:
        Base.metadata.create_all(engine)
        migrate()
        with SessionLocal() as db:
            for p in db.scalars(select(Provider)).all():
                db.delete(p)
            db.query(Activity).delete()
            seed_sample(db)
            db.commit()
        print("Sample providers reset.")
    else:
        init_db()
