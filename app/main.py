from __future__ import annotations

import calendar
import os
import sqlite3
from contextlib import asynccontextmanager
from datetime import date, timedelta
from pathlib import Path
from typing import Optional

from fastapi import FastAPI, HTTPException, Query, status
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from app.database import BASE_DIR, get_db, init_db, utc_now_iso
from app.schemas import (
    BootstrapOut,
    LabelCreate,
    LabelOut,
    LabelUpdate,
    ProjectCreate,
    ProjectOut,
    ProjectUpdate,
    SidebarCounts,
    SubtaskCreate,
    SubtaskOut,
    SubtaskUpdate,
    TaskCreate,
    TaskMove,
    TaskOut,
    TaskToggleOut,
    TaskToggleRequest,
    TaskUpdate,
)

STATIC_DIR = BASE_DIR / "static"


@asynccontextmanager
async def lifespan(_: FastAPI):
    init_db()
    yield


app = FastAPI(
    title="ಸಂಕಲ್ಪ (Sankalpa) Todo API",
    version="1.0.0",
    lifespan=lifespan,
)


def _advance_date(iso_date: str, recurrence: str) -> str:
    d = date.fromisoformat(iso_date)
    if recurrence == "daily":
        return (d + timedelta(days=1)).isoformat()
    if recurrence == "weekly":
        return (d + timedelta(days=7)).isoformat()
    if recurrence == "monthly":
        year = d.year + (1 if d.month == 12 else 0)
        month = 1 if d.month == 12 else d.month + 1
        max_day = calendar.monthrange(year, month)[1]
        return date(year, month, min(d.day, max_day)).isoformat()
    return iso_date


def _build_projects(conn: sqlite3.Connection) -> list[ProjectOut]:
    rows = conn.execute(
        """
        SELECT p.*,
               COALESCE(SUM(CASE WHEN t.is_completed = 0 THEN 1 ELSE 0 END), 0) AS task_count
        FROM projects p
        LEFT JOIN tasks t ON t.project_id = p.id
        GROUP BY p.id
        ORDER BY p.sort_order ASC, p.id ASC
        """
    ).fetchall()
    return [
        ProjectOut(
            id=r["id"],
            name=r["name"],
            color=r["color"],
            is_favorite=bool(r["is_favorite"]),
            is_shared=bool(r["is_shared"]),
            sort_order=r["sort_order"],
            task_count=r["task_count"],
            created_at=r["created_at"],
        )
        for r in rows
    ]


def _build_labels(conn: sqlite3.Connection) -> list[LabelOut]:
    rows = conn.execute(
        """
        SELECT l.*,
               COALESCE(SUM(CASE WHEN t.is_completed = 0 THEN 1 ELSE 0 END), 0) AS task_count
        FROM labels l
        LEFT JOIN task_labels tl ON tl.label_id = l.id
        LEFT JOIN tasks t ON t.id = tl.task_id
        GROUP BY l.id
        ORDER BY l.name COLLATE NOCASE ASC
        """
    ).fetchall()
    return [
        LabelOut(
            id=r["id"],
            name=r["name"],
            color=r["color"],
            is_favorite=bool(r["is_favorite"]),
            task_count=r["task_count"],
            created_at=r["created_at"],
        )
        for r in rows
    ]


def _hydrate_tasks(
    conn: sqlite3.Connection, task_rows: list[sqlite3.Row]
) -> list[TaskOut]:
    if not task_rows:
        return []
    task_ids = [r["id"] for r in task_rows]
    placeholders = ",".join("?" for _ in task_ids)

    lbl_rows = conn.execute(
        f"SELECT task_id, label_id FROM task_labels WHERE task_id IN ({placeholders})",
        task_ids,
    ).fetchall()
    labels_by_task: dict[int, list[int]] = {tid: [] for tid in task_ids}
    for lr in lbl_rows:
        labels_by_task[lr["task_id"]].append(lr["label_id"])

    sub_rows = conn.execute(
        f"""
        SELECT id, task_id, title, is_completed, position
        FROM subtasks
        WHERE task_id IN ({placeholders})
        ORDER BY position ASC, id ASC
        """,
        task_ids,
    ).fetchall()
    subtasks_by_task: dict[int, list[SubtaskOut]] = {tid: [] for tid in task_ids}
    for sr in sub_rows:
        subtasks_by_task[sr["task_id"]].append(
            SubtaskOut(
                id=sr["id"],
                task_id=sr["task_id"],
                title=sr["title"],
                is_completed=bool(sr["is_completed"]),
                position=sr["position"],
            )
        )

    result: list[TaskOut] = []
    for r in task_rows:
        tid = r["id"]
        result.append(
            TaskOut(
                id=tid,
                title=r["title"],
                description=r["description"],
                due_date=r["due_date"],
                priority=r["priority"],
                project_id=r["project_id"],
                is_completed=bool(r["is_completed"]),
                completed_at=r["completed_at"],
                recurrence=r["recurrence"],
                position=r["position"],
                created_at=r["created_at"],
                updated_at=r["updated_at"],
                label_ids=labels_by_task[tid],
                subtasks=subtasks_by_task[tid],
            )
        )
    return result


def _get_task_or_404(conn: sqlite3.Connection, task_id: int) -> TaskOut:
    row = conn.execute("SELECT * FROM tasks WHERE id = ?", (task_id,)).fetchone()
    if row is None:
        raise HTTPException(status_code=404, detail="Task not found")
    return _hydrate_tasks(conn, [row])[0]


def _compute_counts(conn: sqlite3.Connection, today_iso: str) -> SidebarCounts:
    row = conn.execute(
        """
        SELECT
            COALESCE(SUM(CASE WHEN is_completed = 0 AND project_id IS NULL THEN 1 ELSE 0 END), 0) AS inbox,
            COALESCE(SUM(CASE WHEN is_completed = 0 AND due_date IS NOT NULL AND due_date <= ? THEN 1 ELSE 0 END), 0) AS today,
            COALESCE(SUM(CASE WHEN is_completed = 0 AND due_date IS NOT NULL THEN 1 ELSE 0 END), 0) AS upcoming,
            COALESCE(SUM(CASE WHEN is_completed = 0 AND due_date IS NOT NULL AND due_date < ? THEN 1 ELSE 0 END), 0) AS overdue,
            COALESCE(SUM(CASE WHEN is_completed = 1 THEN 1 ELSE 0 END), 0) AS completed
        FROM tasks
        """,
        (today_iso, today_iso),
    ).fetchone()
    return SidebarCounts(
        inbox=row["inbox"],
        today=row["today"],
        upcoming=row["upcoming"],
        overdue=row["overdue"],
        completed=row["completed"],
    )


def _sync_task_labels(
    conn: sqlite3.Connection, task_id: int, label_ids: list[int]
) -> None:
    conn.execute("DELETE FROM task_labels WHERE task_id = ?", (task_id,))
    unique_ids = list(dict.fromkeys(label_ids))
    if not unique_ids:
        return
    placeholders = ",".join("?" for _ in unique_ids)
    valid_rows = conn.execute(
        f"SELECT id FROM labels WHERE id IN ({placeholders})", unique_ids
    ).fetchall()
    valid_ids = {r["id"] for r in valid_rows}
    for lid in unique_ids:
        if lid in valid_ids:
            conn.execute(
                "INSERT OR IGNORE INTO task_labels (task_id, label_id) VALUES (?, ?)",
                (task_id, lid),
            )


# ---------------------------------------------------------------------------
# Health & Bootstrap
# ---------------------------------------------------------------------------


@app.get("/api/health")
def health():
    return {"status": "ok"}


@app.get("/api/bootstrap", response_model=BootstrapOut)
def bootstrap(include_completed: bool = Query(default=True)):
    today_iso = date.today().isoformat()
    with get_db() as conn:
        projects = _build_projects(conn)
        labels = _build_labels(conn)
        if include_completed:
            rows = conn.execute(
                """
                SELECT * FROM tasks
                ORDER BY is_completed ASC, priority ASC, position ASC, id ASC
                """
            ).fetchall()
        else:
            rows = conn.execute(
                """
                SELECT * FROM tasks
                WHERE is_completed = 0
                ORDER BY priority ASC, position ASC, id ASC
                """
            ).fetchall()
        tasks = _hydrate_tasks(conn, rows)
        counts = _compute_counts(conn, today_iso)
    return BootstrapOut(
        today=today_iso,
        projects=projects,
        labels=labels,
        tasks=tasks,
        counts=counts,
    )


# ---------------------------------------------------------------------------
# Tasks
# ---------------------------------------------------------------------------


@app.get("/api/tasks", response_model=list[TaskOut])
def list_tasks(
    view: Optional[str] = Query(default=None),
    project_id: Optional[int] = Query(default=None),
    label_id: Optional[int] = Query(default=None),
    priority: Optional[int] = Query(default=None, ge=1, le=4),
    q: Optional[str] = Query(default=None),
    include_completed: bool = Query(default=False),
):
    today_iso = date.today().isoformat()
    clauses: list[str] = []
    params: list[object] = []

    if not include_completed:
        clauses.append("t.is_completed = 0")

    if view == "inbox":
        clauses.append("t.project_id IS NULL")
    elif view == "today":
        clauses.append("t.due_date IS NOT NULL AND t.due_date <= ?")
        params.append(today_iso)
    elif view == "upcoming":
        clauses.append("t.due_date IS NOT NULL")

    if project_id is not None:
        clauses.append("t.project_id = ?")
        params.append(project_id)

    if priority is not None:
        clauses.append("t.priority = ?")
        params.append(priority)

    if q and q.strip():
        like = f"%{q.strip()}%"
        clauses.append("(t.title LIKE ? OR t.description LIKE ?)")
        params.extend([like, like])

    join_sql = ""
    if label_id is not None:
        join_sql = "INNER JOIN task_labels tl ON tl.task_id = t.id"
        clauses.append("tl.label_id = ?")
        params.append(label_id)

    where_sql = f"WHERE {' AND '.join(clauses)}" if clauses else ""
    sql = f"""
        SELECT DISTINCT t.*
        FROM tasks t
        {join_sql}
        {where_sql}
        ORDER BY t.is_completed ASC, t.priority ASC, t.position ASC, t.id ASC
    """
    with get_db() as conn:
        rows = conn.execute(sql, params).fetchall()
        return _hydrate_tasks(conn, rows)


@app.post("/api/tasks", response_model=TaskOut, status_code=status.HTTP_201_CREATED)
def create_task(payload: TaskCreate):
    now = utc_now_iso()
    with get_db() as conn:
        if payload.project_id is not None:
            proj = conn.execute(
                "SELECT id FROM projects WHERE id = ?", (payload.project_id,)
            ).fetchone()
            if proj is None:
                raise HTTPException(status_code=404, detail="Project not found")

        pos_row = conn.execute(
            "SELECT COALESCE(MAX(position), -1) + 1 AS next_pos FROM tasks"
        ).fetchone()
        next_pos = int(pos_row["next_pos"])

        cur = conn.execute(
            """
            INSERT INTO tasks (
                title, description, due_date, priority, project_id,
                is_completed, completed_at, recurrence, position, created_at, updated_at
            )
            VALUES (?, ?, ?, ?, ?, 0, NULL, ?, ?, ?, ?)
            """,
            (
                payload.title.strip(),
                payload.description.strip(),
                payload.due_date,
                payload.priority,
                payload.project_id,
                payload.recurrence,
                next_pos,
                now,
                now,
            ),
        )
        task_id = int(cur.lastrowid)

        if payload.label_ids:
            _sync_task_labels(conn, task_id, payload.label_ids)

        for idx, sub_title in enumerate(payload.subtasks):
            cleaned = sub_title.strip()
            if cleaned:
                conn.execute(
                    """
                    INSERT INTO subtasks (task_id, title, is_completed, position)
                    VALUES (?, ?, 0, ?)
                    """,
                    (task_id, cleaned, idx),
                )

        return _get_task_or_404(conn, task_id)


@app.get("/api/tasks/{task_id}", response_model=TaskOut)
def get_task(task_id: int):
    with get_db() as conn:
        return _get_task_or_404(conn, task_id)


@app.patch("/api/tasks/{task_id}", response_model=TaskOut)
def update_task(task_id: int, payload: TaskUpdate):
    now = utc_now_iso()
    with get_db() as conn:
        existing = conn.execute(
            "SELECT * FROM tasks WHERE id = ?", (task_id,)
        ).fetchone()
        if existing is None:
            raise HTTPException(status_code=404, detail="Task not found")

        updates: dict[str, object] = {"updated_at": now}

        if payload.title is not None:
            updates["title"] = payload.title.strip()
        if payload.description is not None:
            updates["description"] = payload.description.strip()
        if payload.clear_due_date:
            updates["due_date"] = None
        elif payload.due_date is not None:
            updates["due_date"] = payload.due_date
        if payload.priority is not None:
            updates["priority"] = payload.priority
        if payload.clear_project:
            updates["project_id"] = None
        elif payload.project_id is not None:
            proj = conn.execute(
                "SELECT id FROM projects WHERE id = ?", (payload.project_id,)
            ).fetchone()
            if proj is None:
                raise HTTPException(status_code=404, detail="Project not found")
            updates["project_id"] = payload.project_id
        if payload.recurrence is not None:
            updates["recurrence"] = payload.recurrence
        if payload.position is not None:
            updates["position"] = payload.position
        if payload.is_completed is not None:
            updates["is_completed"] = 1 if payload.is_completed else 0
            updates["completed_at"] = now if payload.is_completed else None

        set_clause = ", ".join(f"{k} = ?" for k in updates)
        conn.execute(
            f"UPDATE tasks SET {set_clause} WHERE id = ?",
            [*updates.values(), task_id],
        )

        if payload.label_ids is not None:
            _sync_task_labels(conn, task_id, payload.label_ids)

        return _get_task_or_404(conn, task_id)


@app.post("/api/tasks/{task_id}/toggle", response_model=TaskToggleOut)
def toggle_task(
    task_id: int, payload: Optional[TaskToggleRequest] = None
):
    force_complete = payload.force_complete if payload else False
    now = utc_now_iso()
    with get_db() as conn:
        existing = conn.execute(
            "SELECT * FROM tasks WHERE id = ?", (task_id,)
        ).fetchone()
        if existing is None:
            raise HTTPException(status_code=404, detail="Task not found")

        is_completed = bool(existing["is_completed"])
        recurrence = existing["recurrence"]
        due_date = existing["due_date"]

        if (
            not is_completed
            and not force_complete
            and recurrence != "none"
            and due_date is not None
        ):
            next_due = _advance_date(due_date, recurrence)
            conn.execute(
                "UPDATE tasks SET due_date = ?, updated_at = ? WHERE id = ?",
                (next_due, now, task_id),
            )
            conn.execute(
                "UPDATE subtasks SET is_completed = 0 WHERE task_id = ?",
                (task_id,),
            )
            return TaskToggleOut(
                task=_get_task_or_404(conn, task_id),
                recurring_advanced=True,
                previous_due_date=due_date,
            )

        new_state = 0 if is_completed else 1
        completed_at = now if new_state == 1 else None
        conn.execute(
            """
            UPDATE tasks
            SET is_completed = ?, completed_at = ?, updated_at = ?
            WHERE id = ?
            """,
            (new_state, completed_at, now, task_id),
        )
        return TaskToggleOut(
            task=_get_task_or_404(conn, task_id),
            recurring_advanced=False,
            previous_due_date=due_date,
        )


@app.patch("/api/tasks/{task_id}/move", response_model=TaskOut)
def move_task(task_id: int, payload: TaskMove):
    now = utc_now_iso()
    with get_db() as conn:
        existing = conn.execute(
            "SELECT * FROM tasks WHERE id = ?", (task_id,)
        ).fetchone()
        if existing is None:
            raise HTTPException(status_code=404, detail="Task not found")

        updates: dict[str, object] = {"updated_at": now}
        if payload.clear_due_date:
            updates["due_date"] = None
        elif payload.due_date is not None:
            updates["due_date"] = payload.due_date
        if payload.position is not None:
            updates["position"] = payload.position
        if payload.project_id is not None:
            proj = conn.execute(
                "SELECT id FROM projects WHERE id = ?", (payload.project_id,)
            ).fetchone()
            if proj is None:
                raise HTTPException(status_code=404, detail="Project not found")
            updates["project_id"] = payload.project_id

        set_clause = ", ".join(f"{k} = ?" for k in updates)
        conn.execute(
            f"UPDATE tasks SET {set_clause} WHERE id = ?",
            [*updates.values(), task_id],
        )
        return _get_task_or_404(conn, task_id)


@app.delete("/api/tasks/{task_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_task(task_id: int):
    with get_db() as conn:
        cur = conn.execute("DELETE FROM tasks WHERE id = ?", (task_id,))
        if cur.rowcount == 0:
            raise HTTPException(status_code=404, detail="Task not found")


# ---------------------------------------------------------------------------
# Subtasks
# ---------------------------------------------------------------------------


@app.post(
    "/api/tasks/{task_id}/subtasks",
    response_model=SubtaskOut,
    status_code=status.HTTP_201_CREATED,
)
def create_subtask(task_id: int, payload: SubtaskCreate):
    with get_db() as conn:
        parent = conn.execute(
            "SELECT id FROM tasks WHERE id = ?", (task_id,)
        ).fetchone()
        if parent is None:
            raise HTTPException(status_code=404, detail="Task not found")
        pos_row = conn.execute(
            "SELECT COALESCE(MAX(position), -1) + 1 AS next_pos FROM subtasks WHERE task_id = ?",
            (task_id,),
        ).fetchone()
        next_pos = int(pos_row["next_pos"])
        cur = conn.execute(
            """
            INSERT INTO subtasks (task_id, title, is_completed, position)
            VALUES (?, ?, 0, ?)
            """,
            (task_id, payload.title.strip(), next_pos),
        )
        sub_id = int(cur.lastrowid)
        row = conn.execute(
            "SELECT * FROM subtasks WHERE id = ?", (sub_id,)
        ).fetchone()
        return SubtaskOut(
            id=row["id"],
            task_id=row["task_id"],
            title=row["title"],
            is_completed=bool(row["is_completed"]),
            position=row["position"],
        )


@app.patch("/api/tasks/{task_id}/subtasks/{subtask_id}", response_model=SubtaskOut)
def update_subtask(task_id: int, subtask_id: int, payload: SubtaskUpdate):
    with get_db() as conn:
        row = conn.execute(
            "SELECT * FROM subtasks WHERE id = ? AND task_id = ?",
            (subtask_id, task_id),
        ).fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="Subtask not found")
        updates: dict[str, object] = {}
        if payload.title is not None:
            updates["title"] = payload.title.strip()
        if payload.is_completed is not None:
            updates["is_completed"] = 1 if payload.is_completed else 0
        if payload.position is not None:
            updates["position"] = payload.position

        if updates:
            set_clause = ", ".join(f"{k} = ?" for k in updates)
            conn.execute(
                f"UPDATE subtasks SET {set_clause} WHERE id = ?",
                [*updates.values(), subtask_id],
            )
        updated = conn.execute(
            "SELECT * FROM subtasks WHERE id = ?", (subtask_id,)
        ).fetchone()
        return SubtaskOut(
            id=updated["id"],
            task_id=updated["task_id"],
            title=updated["title"],
            is_completed=bool(updated["is_completed"]),
            position=updated["position"],
        )


@app.delete(
    "/api/tasks/{task_id}/subtasks/{subtask_id}",
    status_code=status.HTTP_204_NO_CONTENT,
)
def delete_subtask(task_id: int, subtask_id: int):
    with get_db() as conn:
        cur = conn.execute(
            "DELETE FROM subtasks WHERE id = ? AND task_id = ?",
            (subtask_id, task_id),
        )
        if cur.rowcount == 0:
            raise HTTPException(status_code=404, detail="Subtask not found")


# ---------------------------------------------------------------------------
# Projects
# ---------------------------------------------------------------------------


@app.get("/api/projects", response_model=list[ProjectOut])
def list_projects():
    with get_db() as conn:
        return _build_projects(conn)


@app.post(
    "/api/projects",
    response_model=ProjectOut,
    status_code=status.HTTP_201_CREATED,
)
def create_project(payload: ProjectCreate):
    now = utc_now_iso()
    with get_db() as conn:
        pos_row = conn.execute(
            "SELECT COALESCE(MAX(sort_order), -1) + 1 AS next_pos FROM projects"
        ).fetchone()
        try:
            cur = conn.execute(
                """
                INSERT INTO projects (name, color, is_favorite, is_shared, sort_order, created_at)
                VALUES (?, ?, ?, ?, ?, ?)
                """,
                (
                    payload.name.strip(),
                    payload.color.strip(),
                    1 if payload.is_favorite else 0,
                    1 if payload.is_shared else 0,
                    int(pos_row["next_pos"]),
                    now,
                ),
            )
        except sqlite3.IntegrityError:
            raise HTTPException(
                status_code=409, detail="A project with this name already exists"
            )
        proj_id = int(cur.lastrowid)
        projects = _build_projects(conn)
        return next(p for p in projects if p.id == proj_id)


@app.patch("/api/projects/{project_id}", response_model=ProjectOut)
def update_project(project_id: int, payload: ProjectUpdate):
    with get_db() as conn:
        existing = conn.execute(
            "SELECT * FROM projects WHERE id = ?", (project_id,)
        ).fetchone()
        if existing is None:
            raise HTTPException(status_code=404, detail="Project not found")

        updates: dict[str, object] = {}
        if payload.name is not None:
            updates["name"] = payload.name.strip()
        if payload.color is not None:
            updates["color"] = payload.color.strip()
        if payload.is_favorite is not None:
            updates["is_favorite"] = 1 if payload.is_favorite else 0
        if payload.is_shared is not None:
            updates["is_shared"] = 1 if payload.is_shared else 0
        if payload.sort_order is not None:
            updates["sort_order"] = payload.sort_order

        if updates:
            set_clause = ", ".join(f"{k} = ?" for k in updates)
            try:
                conn.execute(
                    f"UPDATE projects SET {set_clause} WHERE id = ?",
                    [*updates.values(), project_id],
                )
            except sqlite3.IntegrityError:
                raise HTTPException(
                    status_code=409, detail="A project with this name already exists"
                )
        projects = _build_projects(conn)
        return next(p for p in projects if p.id == project_id)


@app.delete("/api/projects/{project_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_project(project_id: int):
    with get_db() as conn:
        cur = conn.execute("DELETE FROM projects WHERE id = ?", (project_id,))
        if cur.rowcount == 0:
            raise HTTPException(status_code=404, detail="Project not found")


# ---------------------------------------------------------------------------
# Labels
# ---------------------------------------------------------------------------


@app.get("/api/labels", response_model=list[LabelOut])
def list_labels():
    with get_db() as conn:
        return _build_labels(conn)


@app.post(
    "/api/labels",
    response_model=LabelOut,
    status_code=status.HTTP_201_CREATED,
)
def create_label(payload: LabelCreate):
    now = utc_now_iso()
    with get_db() as conn:
        try:
            cur = conn.execute(
                """
                INSERT INTO labels (name, color, is_favorite, created_at)
                VALUES (?, ?, ?, ?)
                """,
                (
                    payload.name.strip(),
                    payload.color.strip(),
                    1 if payload.is_favorite else 0,
                    now,
                ),
            )
        except sqlite3.IntegrityError:
            raise HTTPException(
                status_code=409, detail="A label with this name already exists"
            )
        label_id = int(cur.lastrowid)
        labels = _build_labels(conn)
        return next(lbl for lbl in labels if lbl.id == label_id)


@app.patch("/api/labels/{label_id}", response_model=LabelOut)
def update_label(label_id: int, payload: LabelUpdate):
    with get_db() as conn:
        existing = conn.execute(
            "SELECT * FROM labels WHERE id = ?", (label_id,)
        ).fetchone()
        if existing is None:
            raise HTTPException(status_code=404, detail="Label not found")

        updates: dict[str, object] = {}
        if payload.name is not None:
            updates["name"] = payload.name.strip()
        if payload.color is not None:
            updates["color"] = payload.color.strip()
        if payload.is_favorite is not None:
            updates["is_favorite"] = 1 if payload.is_favorite else 0

        if updates:
            set_clause = ", ".join(f"{k} = ?" for k in updates)
            try:
                conn.execute(
                    f"UPDATE labels SET {set_clause} WHERE id = ?",
                    [*updates.values(), label_id],
                )
            except sqlite3.IntegrityError:
                raise HTTPException(
                    status_code=409, detail="A label with this name already exists"
                )
        labels = _build_labels(conn)
        return next(lbl for lbl in labels if lbl.id == label_id)


@app.delete("/api/labels/{label_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_label(label_id: int):
    with get_db() as conn:
        cur = conn.execute("DELETE FROM labels WHERE id = ?", (label_id,))
        if cur.rowcount == 0:
            raise HTTPException(status_code=404, detail="Label not found")


# ---------------------------------------------------------------------------
# Static Frontend
# ---------------------------------------------------------------------------

if STATIC_DIR.exists():
    app.mount("/static", StaticFiles(directory=str(STATIC_DIR)), name="static")


@app.get("/", include_in_schema=False)
def serve_index():
    index_path = STATIC_DIR / "index.html"
    if not index_path.exists():
        raise HTTPException(status_code=404, detail="Frontend not found")
    return FileResponse(str(index_path))


DEFAULT_HOST = os.environ.get("HOST", "0.0.0.0")
DEFAULT_PORT = int(os.environ.get("PORT", "8269"))


if __name__ == "__main__":
    import uvicorn

    uvicorn.run("app.main:app", host=DEFAULT_HOST, port=DEFAULT_PORT, reload=True)
