import os
from contextlib import asynccontextmanager

from fastapi import FastAPI

from . import ai, jobs, mailer
from .routers import admin, auth, enrollments, groups, providers, tasks
from .seed import init_db


@asynccontextmanager
async def lifespan(app: FastAPI):
    init_db()
    print("  Email:", f"LIVE (sending as {mailer.email_from()})" if mailer.email_live() else "copy & paste (no SMTP_PASSWORD)")
    print("  AI mode:", "LIVE (Claude API key found)" if ai.ai_live() else "DEMO (no ANTHROPIC_API_KEY: no AI calls are made)")
    if not os.environ.get("CREDFLOW_NO_JOBS"):  # tests turn the daily thread off
        jobs.start()
    yield


app = FastAPI(title="CredFlow AI API", lifespan=lifespan)
app.include_router(auth.router)
app.include_router(providers.router)
app.include_router(groups.router)
app.include_router(enrollments.router)
app.include_router(admin.router)
app.include_router(tasks.router)


@app.get("/api/health")
def health():
    return {"ok": True, "ai_live": ai.ai_live()}
