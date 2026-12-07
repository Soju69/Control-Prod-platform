import asyncio
import os
import secrets
import sqlite3
import subprocess
import tempfile
from threading import Lock
from concurrent.futures import ThreadPoolExecutor
from contextlib import asynccontextmanager, closing
from datetime import datetime, timezone
from pathlib import Path
from typing import Annotated, Literal

from fastapi import Depends, FastAPI, Header, HTTPException
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, EmailStr, StringConstraints
from starlette.background import BackgroundTask

from . import runtime

Slug = Annotated[str, StringConstraints(pattern=r"^[a-z0-9][a-z0-9-]{1,39}[a-z0-9]$")]
Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=2, max_length=90)]
Password = Annotated[str, StringConstraints(min_length=10, max_length=128, pattern=r"^[^\r\n]+$")]
Prompt = Annotated[str, StringConstraints(max_length=8000)]
Knowledge = Annotated[str, StringConstraints(max_length=24000)]


class Create(BaseModel):
    name: Name
    slug: Slug
    email: EmailStr
    password: Password


class Assistant(BaseModel):
    prompt: Prompt
    knowledge: Knowledge


class InstanceSettings(BaseModel):
    name: Name | None = None
    db_label: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=60)] | None = None


class Action(BaseModel):
    action: Literal["start", "stop", "restart"]
    password: Password | None = None


def query(statement, *values):
    with closing(sqlite3.connect(runtime.ROOT / "panel.sqlite3")) as connection, connection:
        connection.row_factory = sqlite3.Row
        return [dict(row) for row in connection.execute(statement, values).fetchall()]


def view(row):
    account = runtime.origin(row)
    return {**row, "public_url": f"{account}/studio/{row['slug']}", "login_url": f"{account}/login"}


def get(slug):
    rows = query("SELECT * FROM instances WHERE slug = ?", slug)
    if not rows:
        raise HTTPException(404, "Инстанс не найден")
    return rows[0]


def update_observation(row, status="running"):
    try:
        metrics = runtime.observe(row)
    except (OSError, ValueError, RuntimeError, subprocess.TimeoutExpired):
        query("UPDATE instances SET status = 'degraded', checked_at = ? WHERE id = ? AND status = ?",
              datetime.now(timezone.utc).isoformat(), row["id"], status)
    else:
        query("""UPDATE instances SET status = 'running', visits = ?, bookings = ?, period_end = ?,
                 checked_at = ?, error = NULL WHERE id = ? AND status = ?""",
              metrics["visits"], metrics["bookings"], metrics["period_end"],
              datetime.now(timezone.utc).isoformat(), row["id"], status)


def operate(row, action, password):
    try:
        if action == "stop":
            runtime.compose(row, "stop", timeout=120)
            query("UPDATE instances SET status = 'stopped' WHERE id = ?", row["id"])
            return
        if action == "restart":
            runtime.compose(row, "stop", timeout=120)
        runtime.launch(row, password)
        update_observation(row, "deploying")
    except Exception as error:
        message = str(error) if type(error) is RuntimeError else "Операция завершилась ошибкой или истекло время ожидания"
        query("UPDATE instances SET status = 'failed', error = ? WHERE id = ?", message, row["id"])


def monitor():
    for row in query("SELECT * FROM instances WHERE status IN ('running', 'degraded')"):
        update_observation(row, row["status"])


async def poll():
    while True:
        await asyncio.to_thread(monitor)
        await asyncio.sleep(30)


@asynccontextmanager
async def lifespan(app):
    app.state.token = os.environ.get("CONTROL_ADMIN_TOKEN", "")
    if len(app.state.token) < 24:
        raise RuntimeError("Установите CONTROL_ADMIN_TOKEN длиной не менее 24 символов")
    runtime.ROOT.mkdir(parents=True, exist_ok=True, mode=0o700)
    query("""CREATE TABLE IF NOT EXISTS instances (
        id INTEGER PRIMARY KEY AUTOINCREMENT, slug TEXT UNIQUE NOT NULL, name TEXT NOT NULL,
        email TEXT NOT NULL, status TEXT NOT NULL, prompt TEXT NOT NULL DEFAULT '',
        knowledge TEXT NOT NULL DEFAULT '', error TEXT, visits INTEGER, bookings INTEGER,
        period_end TEXT, checked_at TEXT, db_label TEXT NOT NULL DEFAULT 'PostgreSQL'
    )""")
    if "db_label" not in {column["name"] for column in query("PRAGMA table_info(instances)")}:
        query("ALTER TABLE instances ADD COLUMN db_label TEXT NOT NULL DEFAULT 'PostgreSQL'")
    query("""UPDATE instances SET status = 'failed', error = 'Операция прервана перезапуском панели'
             WHERE status IN ('deploying', 'stopping')""")
    app.state.operations = ThreadPoolExecutor(max_workers=1)
    task = asyncio.create_task(poll())
    try:
        yield
    finally:
        task.cancel()
        app.state.operations.shutdown(cancel_futures=True)


app = FastAPI(title="Control Prod", lifespan=lifespan)


def authenticate(authorization: Annotated[str, Header()] = ""):
    expected = f"Bearer {app.state.token}".encode()
    if not secrets.compare_digest(expected, authorization.encode()):
        raise HTTPException(401, "Укажите токен администратора")


admin = [Depends(authenticate)]
settings_lock = Lock()


@app.get("/api/instances", dependencies=admin)
def list_instances():
    return [view(row) for row in query("SELECT * FROM instances ORDER BY id DESC")]


@app.post("/api/instances", status_code=202, dependencies=admin)
def create(data: Create):
    try:
        row, = query("""INSERT INTO instances (slug, name, email, status)
                        VALUES (?, ?, ?, 'deploying') RETURNING *""",
                     data.slug, data.name, str(data.email).lower())
    except sqlite3.IntegrityError as error:
        raise HTTPException(409, "Этот адрес уже занят") from error
    app.state.operations.submit(operate, row, "start", data.password)
    return view(row)


@app.post("/api/instances/{slug}/actions", status_code=202, dependencies=admin)
def action(slug: Slug, data: Action):
    get(slug)
    status = "stopping" if data.action == "stop" else "deploying"
    with settings_lock:
        rows = query("""UPDATE instances SET status = ?, error = NULL WHERE slug = ?
                        AND status NOT IN ('deploying', 'stopping') RETURNING *""", status, slug)
    if not rows:
        raise HTTPException(409, "Дождитесь завершения текущей операции")
    app.state.operations.submit(operate, rows[0], data.action, data.password)
    return view(rows[0])


@app.put("/api/instances/{slug}/assistant", dependencies=admin)
def update_assistant(slug: Slug, data: Assistant):
    with settings_lock:
        row = get(slug)
        if row["status"] in ("deploying", "stopping"):
            raise HTTPException(409, "Дождитесь завершения текущей операции")
        row.update(data.model_dump())
        runtime.assistant_config(row)
        updated, = query("UPDATE instances SET prompt = ?, knowledge = ? WHERE slug = ? RETURNING *",
                         data.prompt, data.knowledge, slug)
        return view(updated)


@app.patch("/api/instances/{slug}/settings", dependencies=admin)
def instance_settings(slug: Slug, data: InstanceSettings):
    updated = query("""UPDATE instances SET name = COALESCE(?, name), db_label = COALESCE(?, db_label)
                       WHERE slug = ? RETURNING *""",
                    data.name, data.db_label, slug)
    if not updated:
        raise HTTPException(404, "Инстанс не найден")
    return view(updated[0])


@app.get("/api/instances/{slug}/database", dependencies=admin)
def database_status(slug: Slug):
    row = get(slug)
    try:
        result = runtime.sql(row, "SELECT pg_database_size(current_database())")
        return {"ok": True, "size_bytes": int(result)}
    except (OSError, ValueError, RuntimeError, subprocess.TimeoutExpired) as error:
        raise HTTPException(503, "База данных недоступна") from error


@app.get("/api/instances/{slug}/database/backup", dependencies=admin)
def database_backup(slug: Slug):
    row = get(slug)
    with tempfile.NamedTemporaryFile(prefix="backup-", dir=runtime.ROOT, delete=False) as stream:
        path = Path(stream.name)
        try:
            runtime.compose(row, "exec", "-T", "db", "pg_dump", "-U", "studio", "-Fc", "studio",
                            timeout=300, output=stream)
        except (OSError, RuntimeError, subprocess.TimeoutExpired) as error:
            path.unlink(missing_ok=True)
            raise HTTPException(503, "Не удалось создать резервную копию") from error
    return FileResponse(path, filename=f"{slug}.dump", media_type="application/octet-stream",
                        headers={"Cache-Control": "no-store"},
                        background=BackgroundTask(path.unlink, missing_ok=True))


app.mount("/", StaticFiles(directory=Path(__file__).resolve().parents[1] / "web", html=True), name="web")
