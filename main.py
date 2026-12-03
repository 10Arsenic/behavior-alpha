"""BEHAVIOR // ALPHA - FastAPI server.

Run from this folder:   python -m uvicorn main:app --port 8000
Then open:              http://localhost:8000
"""
from __future__ import annotations

import asyncio
import json
import re
from contextlib import asynccontextmanager
from pathlib import Path
from typing import AsyncIterator

from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent
load_dotenv(BASE_DIR / ".env")  # must run before agents reads the environment

from fastapi import FastAPI, HTTPException  # noqa: E402
from fastapi.responses import FileResponse, StreamingResponse  # noqa: E402
from fastapi.staticfiles import StaticFiles  # noqa: E402
from pydantic import BaseModel, Field, field_validator  # noqa: E402

import agents  # noqa: E402
import case_studies  # noqa: E402
import database  # noqa: E402

STATIC_DIR = BASE_DIR / "static"


@asynccontextmanager
async def lifespan(_: FastAPI) -> AsyncIterator[None]:
    database.init_db()
    yield


app = FastAPI(title="BEHAVIOR // ALPHA", lifespan=lifespan)
app.mount("/static", StaticFiles(directory=STATIC_DIR), name="static")


# ------------------------------------------------------------------ models

class AuditRequest(BaseModel):
    decision: str = Field(min_length=20, max_length=6000)
    title: str | None = Field(default=None, max_length=120)
    stake: str | None = Field(default=None, max_length=120)
    horizon: str | None = Field(default=None, max_length=120)
    confidence: int | None = Field(default=None, ge=0, le=100)

    @field_validator("decision", "title", "stake", "horizon", mode="before")
    @classmethod
    def _strip(cls, value: object) -> object:
        if isinstance(value, str):
            value = value.strip()
            return value or None
        return value


class PresetRequest(BaseModel):
    name: str = Field(min_length=1, max_length=40)
    fomo: int = Field(ge=0, le=100)
    loss_aversion: int = Field(ge=0, le=100)
    herd_panic: int = Field(ge=0, le=100)
    overconfidence: int = Field(ge=0, le=100)

    @field_validator("name", mode="before")
    @classmethod
    def _strip(cls, value: object) -> object:
        return value.strip() if isinstance(value, str) else value


HANDLE_PATTERN = r"^[A-Za-z0-9_\- ]{2,20}$"


class ProgressRequest(BaseModel):
    handle: str = Field(pattern=HANDLE_PATTERN)
    level_id: str = Field(pattern=r"^[a-z0-9_\-]{1,30}$")
    stars: int = Field(ge=0, le=3)
    score: int = Field(ge=0, le=100)


class CoachRequest(BaseModel):
    level: str = Field(max_length=80)
    bias: str = Field(max_length=80)
    passed: bool
    discipline: int = Field(ge=0, le=100)
    metrics: dict[str, float | int | str] = Field(default_factory=dict)

    @field_validator("metrics")
    @classmethod
    def _cap(cls, value: dict) -> dict:
        if len(value) > 20 or any(len(k) > 40 or (isinstance(v, str) and len(v) > 60) for k, v in value.items()):
            raise ValueError("metrics too large")
        return value


# ------------------------------------------------------------------ pages

@app.get("/", include_in_schema=False)
def index() -> FileResponse:
    return FileResponse(STATIC_DIR / "index.html", headers={"Cache-Control": "no-cache"})


@app.get("/api/health")
def health() -> dict:
    return {"api_key_configured": agents.api_key_configured(), "model": agents.MODEL}


@app.get("/api/cases")
def cases() -> dict:
    return case_studies.payload()


# ------------------------------------------------------------------ audits

def _event(payload: dict) -> str:
    return json.dumps(payload) + "\n"


async def _audit_stream(req: AuditRequest) -> AsyncIterator[str]:
    """Run the 3-agent pipeline, emitting one JSON object per line as each stage changes."""
    brief = agents.build_brief(req.decision, req.stake, req.horizon, req.confidence)
    tasks = {
        asyncio.create_task(agents.run_prospect(brief)): "prospect",
        asyncio.create_task(agents.run_biases(brief)): "biases",
    }
    try:
        yield _event({"type": "stage", "agent": "prospect", "status": "running"})
        yield _event({"type": "stage", "agent": "biases", "status": "running"})

        reports: dict[str, dict] = {}
        pending = set(tasks)
        while pending:
            done, pending = await asyncio.wait(pending, return_when=asyncio.FIRST_COMPLETED)
            for task in done:
                name = tasks[task]
                reports[name] = task.result()  # re-raises AgentError from the agent
                yield _event({"type": "stage", "agent": name, "status": "done"})

        yield _event({"type": "stage", "agent": "arbiter", "status": "running"})
        verdict = await agents.run_arbiter(brief, reports["prospect"], reports["biases"])
        yield _event({"type": "stage", "agent": "arbiter", "status": "done"})

        result = {"prospect": reports["prospect"], "biases": reports["biases"], "verdict": verdict, "model": agents.MODEL}
        title = req.title or (req.decision[:70] + ("..." if len(req.decision) > 70 else ""))
        context = {"stake": req.stake, "horizon": req.horizon, "confidence": req.confidence}
        saved = await asyncio.to_thread(database.save_audit, title, req.decision, context, result)
        yield _event({"type": "result", "audit": saved})
    except agents.AgentError as exc:
        yield _event({"type": "error", "message": str(exc)})
    except Exception as exc:  # keep the stream well-formed for the client
        yield _event({"type": "error", "message": f"Unexpected server error: {type(exc).__name__}"})
    finally:
        for task in tasks:
            if not task.done():
                task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)


@app.post("/api/audit")
async def create_audit(req: AuditRequest) -> StreamingResponse:
    return StreamingResponse(
        _audit_stream(req),
        media_type="application/x-ndjson",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


@app.get("/api/audits")
def list_audits() -> list[dict]:
    return database.list_audits()


@app.get("/api/audits/{audit_id}")
def get_audit(audit_id: int) -> dict:
    audit = database.get_audit(audit_id)
    if audit is None:
        raise HTTPException(status_code=404, detail="Audit not found")
    return audit


@app.delete("/api/audits/{audit_id}")
def delete_audit(audit_id: int) -> dict:
    if not database.delete_audit(audit_id):
        raise HTTPException(status_code=404, detail="Audit not found")
    return {"deleted": audit_id}


# ----------------------------------------------------------------- presets

@app.get("/api/presets")
def list_presets() -> list[dict]:
    return database.list_presets()


@app.post("/api/presets")
def save_preset(req: PresetRequest) -> dict:
    return database.upsert_preset(req.name, req.fomo, req.loss_aversion, req.herd_panic, req.overconfidence)


@app.delete("/api/presets/{preset_id}")
def delete_preset(preset_id: int) -> dict:
    if not database.delete_preset(preset_id):
        raise HTTPException(status_code=404, detail="Preset not found")
    return {"deleted": preset_id}


# ----------------------------------------------------------------- academy

@app.get("/api/progress/{handle}")
def get_progress(handle: str) -> dict:
    handle = handle.strip()
    if not re.fullmatch(HANDLE_PATTERN, handle):
        raise HTTPException(status_code=422, detail="Student name must be 2-20 letters, numbers, spaces, - or _")
    return database.get_progress(handle)


@app.post("/api/progress")
def save_progress(req: ProgressRequest) -> dict:
    return database.record_progress(req.handle.strip(), req.level_id, req.stars, req.score)


@app.get("/api/leaderboard")
def leaderboard() -> list[dict]:
    return database.leaderboard()


@app.post("/api/coach")
async def coach(req: CoachRequest) -> dict:
    try:
        return await agents.run_coach(req.model_dump())
    except agents.AgentError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
