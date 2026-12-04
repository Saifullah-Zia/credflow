import logging
import os
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from sqlalchemy import text

from .config import settings
from .db import engine

from . import ai, jobs, mailer
from .routers import admin, auth, enrollments, extension, groups, inbox, portal, providers, tasks
from .seed import init_db


@asynccontextmanager
async def lifespan(app: FastAPI):
    init_db()
    print("  Email:", f"LIVE (sending as {mailer.email_from()})" if mailer.email_live() else "copy & paste (no SMTP_PASSWORD)")
    print("  AI mode:", "LIVE (Claude API key found)" if ai.ai_live() else "DEMO (no ANTHROPIC_API_KEY: no AI calls are made)")
    if not os.environ.get("CREDFLOW_NO_JOBS") and settings.run_jobs:  # tests turn the job thread off
        jobs.start()  # each run claims a unique key in the database, so restarts or replicas cannot run it twice
    yield


logging.basicConfig(level=settings.log_level.upper(), format="%(asctime)s %(levelname)s %(name)s: %(message)s")
app = FastAPI(title="CredFlow AI API", lifespan=lifespan,
              docs_url=None if settings.production else "/docs", redoc_url=None, openapi_url=None if settings.production else "/openapi.json")
_origins = [o.strip() for o in settings.cors_origins.split(",") if o.strip()]
if _origins:
    # Only the listed origins (the web app domain and the extension id). Cookies are never sent cross-site (SameSite=Lax).
    app.add_middleware(CORSMiddleware, allow_origins=_origins, allow_credentials=False,
                       allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE"], allow_headers=["Authorization", "Content-Type"])


@app.middleware("http")
async def security_headers(request, call_next):
    resp = await call_next(request)
    resp.headers.setdefault("X-Content-Type-Options", "nosniff")
    resp.headers.setdefault("Referrer-Policy", "no-referrer")
    resp.headers.setdefault("X-Frame-Options", "DENY")
    if settings.production:
        resp.headers.setdefault("Strict-Transport-Security", "max-age=31536000; includeSubDomains")
    return resp
app.include_router(auth.router)
app.include_router(providers.router)
app.include_router(groups.router)
app.include_router(enrollments.router)
app.include_router(admin.router)
app.include_router(tasks.router)
app.include_router(portal.router)
app.include_router(inbox.router)
app.include_router(extension.router)


@app.get("/api/health")
def health():
    """For Railway's health check: the app answers and the database is reachable."""
    try:
        with engine.connect() as c:
            c.execute(text("SELECT 1"))
    except Exception:  # noqa: BLE001
        return JSONResponse({"ok": False, "database": False}, status_code=503)
    return {"ok": True, "database": True, "ai_live": ai.ai_live(), "environment": settings.environment}
