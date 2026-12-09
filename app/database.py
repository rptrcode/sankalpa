from __future__ import annotations

import os
import sqlite3
from contextlib import contextmanager
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Iterator

BASE_DIR = Path(__file__).resolve().parent.parent
DEFAULT_DB_PATH = BASE_DIR / "sankalpa.db"


def get_db_path() -> Path:
    custom = os.environ.get("SANKALPA_DB_PATH")
    if custom:
        return Path(custom)
    return DEFAULT_DB_PATH


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat()


def open_connection() -> sqlite3.Connection:
    db_path = get_db_path()
    db_path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(db_path), check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON;")
    conn.execute("PRAGMA journal_mode = WAL;")
    return conn


@contextmanager
def get_db() -> Iterator[sqlite3.Connection]:
    conn = open_connection()
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS app_meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS projects (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE,
    color TEXT NOT NULL DEFAULT '#38bdf8',
    is_favorite INTEGER NOT NULL DEFAULT 0,
    is_shared INTEGER NOT NULL DEFAULT 0,
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS labels (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE,
    color TEXT NOT NULL DEFAULT '#c084fc',
    is_favorite INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS tasks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    due_date TEXT,
    priority INTEGER NOT NULL DEFAULT 4 CHECK(priority BETWEEN 1 AND 4),
    project_id INTEGER REFERENCES projects(id) ON DELETE SET NULL,
    is_completed INTEGER NOT NULL DEFAULT 0,
    completed_at TEXT,
    recurrence TEXT NOT NULL DEFAULT 'none' CHECK(recurrence IN ('none', 'daily', 'weekly', 'monthly')),
    position INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS task_labels (
    task_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    label_id INTEGER NOT NULL REFERENCES labels(id) ON DELETE CASCADE,
    PRIMARY KEY (task_id, label_id)
);

CREATE TABLE IF NOT EXISTS subtasks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    task_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    is_completed INTEGER NOT NULL DEFAULT 0,
    position INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_tasks_due_date ON tasks(due_date);
CREATE INDEX IF NOT EXISTS idx_tasks_project_id ON tasks(project_id);
CREATE INDEX IF NOT EXISTS idx_tasks_completed ON tasks(is_completed);
CREATE INDEX IF NOT EXISTS idx_subtasks_task_id ON subtasks(task_id);
"""


def _seed_sample_data(conn: sqlite3.Connection) -> None:
    meta = conn.execute(
        "SELECT value FROM app_meta WHERE key = 'seeded'"
    ).fetchone()
    if meta is not None:
        return

    existing = conn.execute("SELECT COUNT(*) AS cnt FROM tasks").fetchone()
    if existing and existing["cnt"] > 0:
        conn.execute(
            "INSERT OR REPLACE INTO app_meta(key, value) VALUES ('seeded', '1')"
        )
        return

    now = utc_now_iso()
    today = date.today()
    d0 = today.isoformat()
    d1 = (today + timedelta(days=1)).isoformat()
    d2 = (today + timedelta(days=2)).isoformat()
    d3 = (today + timedelta(days=3)).isoformat()
    d4 = (today + timedelta(days=4)).isoformat()

    projects_data = [
        ("Home", "#22c55e", 1, 1, 0),
        ("Study", "#a855f7", 1, 0, 1),
        ("Trip Preparation", "#38bdf8", 0, 1, 2),
    ]
    project_ids: dict[str, int] = {}
    for name, color, is_fav, is_shared, order in projects_data:
        cur = conn.execute(
            """
            INSERT INTO projects (name, color, is_favorite, is_shared, sort_order, created_at)
            VALUES (?, ?, ?, ?, ?, ?)
            """,
            (name, color, is_fav, is_shared, order, now),
        )
        project_ids[name] = int(cur.lastrowid)

    labels_data = [
        ("packing", "#38bdf8", 0),
        ("revision", "#c084fc", 1),
        ("chores", "#22c55e", 0),
        ("errands", "#f59e0b", 0),
    ]
    label_ids: dict[str, int] = {}
    for name, color, is_fav in labels_data:
        cur = conn.execute(
            """
            INSERT INTO labels (name, color, is_favorite, created_at)
            VALUES (?, ?, ?, ?)
            """,
            (name, color, is_fav, now),
        )
        label_ids[name] = int(cur.lastrowid)

    sample_tasks = [
        # Today
        {
            "title": "Book train & hotel confirmations",
            "description": "Double-check booking reference numbers, check-in timings, and save PDF copies offline.",
            "due_date": d0,
            "priority": 1,
            "project": "Trip Preparation",
            "labels": ["packing"],
            "recurrence": "none",
            "subtasks": ["Verify hotel check-in time", "Save offline tickets on phone"],
        },
        {
            "title": "Revise Chapter 4 — Database Indexing",
            "description": "Review B-tree vs hash indexes and summarize query optimization trade-offs.",
            "due_date": d0,
            "priority": 2,
            "project": "Study",
            "labels": ["revision"],
            "recurrence": "none",
            "subtasks": [],
        },
        {
            "title": "Pay monthly electricity & Wi-Fi bills",
            "description": "Clear utility payments before the due date and archive receipts.",
            "due_date": d0,
            "priority": 2,
            "project": "Home",
            "labels": ["chores"],
            "recurrence": "monthly",
            "subtasks": [],
        },
        {
            "title": "Buy groceries & pantry staples",
            "description": "Restock essentials for the week before trip packing starts.",
            "due_date": d0,
            "priority": 2,
            "project": "Home",
            "labels": ["errands"],
            "recurrence": "none",
            "subtasks": ["Fresh vegetables & fruit", "Coffee, oats & milk"],
        },
        {
            "title": "Complete 2 practice problem sets",
            "description": "Time-box 45 minutes per set and note mistakes for weekend review.",
            "due_date": d0,
            "priority": 2,
            "project": "Study",
            "labels": ["revision"],
            "recurrence": "none",
            "subtasks": [],
        },
        {
            "title": "Check passport, ID & travel insurance",
            "description": "Keep government ID, insurance card, and emergency contacts in travel pouch.",
            "due_date": d0,
            "priority": 2,
            "project": "Trip Preparation",
            "labels": ["packing"],
            "recurrence": "none",
            "subtasks": [],
        },
        # Tomorrow
        {
            "title": "Pack clothing & toiletries checklist",
            "description": "Pack weather-appropriate outfits, chargers, and travel-sized toiletries.",
            "due_date": d1,
            "priority": 3,
            "project": "Trip Preparation",
            "labels": ["packing"],
            "recurrence": "none",
            "subtasks": ["Chargers & power bank", "Light jacket & walking shoes"],
        },
        {
            "title": "Summarize lecture notes into flashcards",
            "description": "Convert key definitions and formulas into active-recall cards.",
            "due_date": d1,
            "priority": 4,
            "project": "Study",
            "labels": ["revision"],
            "recurrence": "weekly",
            "subtasks": [],
        },
        # Day +2
        {
            "title": "Clean kitchen & run laundry cycle",
            "description": "Wash travel clothes, clear the fridge, and take out recycling.",
            "due_date": d2,
            "priority": 4,
            "project": "Home",
            "labels": ["chores"],
            "recurrence": "weekly",
            "subtasks": [],
        },
        {
            "title": "Watch recorded seminar & take notes",
            "description": "Pause to work through the two live coding exercises.",
            "due_date": d2,
            "priority": 4,
            "project": "Study",
            "labels": ["revision"],
            "recurrence": "none",
            "subtasks": [],
        },
        # Day +3
        {
            "title": "Download offline maps & trip itinerary",
            "description": "Pin hotel, transit stations, and local restaurants in offline maps.",
            "due_date": d3,
            "priority": 3,
            "project": "Trip Preparation",
            "labels": ["packing"],
            "recurrence": "none",
            "subtasks": [],
        },
        {
            "title": "Water indoor plants before leaving",
            "description": "Move balcony pots out of direct sun and fill self-watering globes.",
            "due_date": d3,
            "priority": 4,
            "project": "Home",
            "labels": ["chores"],
            "recurrence": "weekly",
            "subtasks": [],
        },
        {
            "title": "Mock quiz & weak-topic review",
            "description": "Take a 30-minute timed quiz and revisit any missed concepts.",
            "due_date": d3,
            "priority": 4,
            "project": "Study",
            "labels": ["revision"],
            "recurrence": "weekly",
            "subtasks": [],
        },
        # Day +4
        {
            "title": "Confirm airport cab & home lock-up checklist",
            "description": "Unplug appliances, check window locks, and confirm pickup time.",
            "due_date": d4,
            "priority": 2,
            "project": "Trip Preparation",
            "labels": ["errands"],
            "recurrence": "none",
            "subtasks": [],
        },
        # Inbox (no due date, no project)
        {
            "title": "Compare noise-cancelling headphones for travel",
            "description": "Check battery life and carry-case size before ordering.",
            "due_date": None,
            "priority": 4,
            "project": None,
            "labels": ["packing"],
            "recurrence": "none",
            "subtasks": [],
        },
        {
            "title": "Organize study desk & bookshelf",
            "description": "Clear loose papers and sort notebooks by subject.",
            "due_date": None,
            "priority": 3,
            "project": None,
            "labels": ["chores"],
            "recurrence": "none",
            "subtasks": ["Sort notebooks by subject", "Tidy desk cables"],
        },
    ]

    for idx, item in enumerate(sample_tasks):
        proj_id = project_ids[item["project"]] if item["project"] else None
        cur = conn.execute(
            """
            INSERT INTO tasks (
                title, description, due_date, priority, project_id,
                is_completed, completed_at, recurrence, position, created_at, updated_at
            )
            VALUES (?, ?, ?, ?, ?, 0, NULL, ?, ?, ?, ?)
            """,
            (
                item["title"],
                item["description"],
                item["due_date"],
                item["priority"],
                proj_id,
                item["recurrence"],
                idx,
                now,
                now,
            ),
        )
        task_id = int(cur.lastrowid)

        for lbl in item["labels"]:
            conn.execute(
                "INSERT INTO task_labels (task_id, label_id) VALUES (?, ?)",
                (task_id, label_ids[lbl]),
            )

        for s_idx, s_title in enumerate(item["subtasks"]):
            conn.execute(
                """
                INSERT INTO subtasks (task_id, title, is_completed, position)
                VALUES (?, ?, 0, ?)
                """,
                (task_id, s_title, s_idx),
            )

    conn.execute(
        "INSERT OR REPLACE INTO app_meta(key, value) VALUES ('seeded', '1')"
    )


def init_db(seed: bool = True) -> None:
    with get_db() as conn:
        conn.executescript(SCHEMA_SQL)
        if seed:
            _seed_sample_data(conn)
