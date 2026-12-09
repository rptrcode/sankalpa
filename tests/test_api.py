from __future__ import annotations

from datetime import date, timedelta
import pytest
from fastapi.testclient import TestClient

from app.database import init_db
from app.main import app


@pytest.fixture()
def client(tmp_path, monkeypatch):
    db_file = tmp_path / "test_sankalpa.db"
    monkeypatch.setenv("SANKALPA_DB_PATH", str(db_file))
    init_db(seed=True)
    with TestClient(app) as tc:
        yield tc


def test_health_and_frontend_served(client: TestClient):
    res = client.get("/api/health")
    assert res.status_code == 200
    assert res.json() == {"status": "ok"}

    home = client.get("/")
    assert home.status_code == 200
    assert "ಸಂಕಲ್ಪ" in home.text
    assert "(Sankalpa)" in home.text


def test_bootstrap_contains_seeded_data(client: TestClient):
    res = client.get("/api/bootstrap")
    assert res.status_code == 200
    data = res.json()
    assert data["today"] == date.today().isoformat()
    project_names = {p["name"] for p in data["projects"]}
    assert {"Home", "Study", "Trip Preparation"}.issubset(project_names)
    assert len(data["labels"]) >= 4
    assert len(data["tasks"]) >= 10
    assert data["counts"]["today"] >= 1
    assert data["counts"]["inbox"] >= 1


def test_project_and_label_crud(client: TestClient):
    # Create project
    p_res = client.post(
        "/api/projects",
        json={"name": "Q4 Launch", "color": "#22c55e", "is_favorite": True},
    )
    assert p_res.status_code == 201
    proj = p_res.json()
    assert proj["name"] == "Q4 Launch"
    assert proj["is_favorite"] is True

    # Duplicate project name -> 409
    dup = client.post("/api/projects", json={"name": "Q4 Launch"})
    assert dup.status_code == 409

    # Update project
    upd = client.patch(
        f"/api/projects/{proj['id']}",
        json={"name": "Q4 Product Launch", "is_favorite": False},
    )
    assert upd.status_code == 200
    assert upd.json()["name"] == "Q4 Product Launch"
    assert upd.json()["is_favorite"] is False

    # Create label
    l_res = client.post(
        "/api/labels",
        json={"name": "urgent-review", "color": "#e0565b", "is_favorite": True},
    )
    assert l_res.status_code == 201
    lbl = l_res.json()
    assert lbl["name"] == "urgent-review"

    # Delete project and label
    assert client.delete(f"/api/projects/{proj['id']}").status_code == 204
    assert client.delete(f"/api/labels/{lbl['id']}").status_code == 204


def test_task_subtask_and_move_lifecycle(client: TestClient):
    today_iso = date.today().isoformat()
    tomorrow_iso = (date.today() + timedelta(days=1)).isoformat()

    proj = client.post("/api/projects", json={"name": "Engineering"}).json()
    lbl = client.post("/api/labels", json={"name": "backend"}).json()

    # Create task with subtasks and labels
    create_res = client.post(
        "/api/tasks",
        json={
            "title": "Build SQLite migration",
            "description": "Add WAL mode and indexes",
            "due_date": today_iso,
            "priority": 1,
            "project_id": proj["id"],
            "label_ids": [lbl["id"]],
            "subtasks": ["Write schema", "Add tests"],
        },
    )
    assert create_res.status_code == 201
    task = create_res.json()
    assert task["priority"] == 1
    assert task["label_ids"] == [lbl["id"]]
    assert len(task["subtasks"]) == 2

    # Toggle a subtask
    sub_id = task["subtasks"][0]["id"]
    sub_res = client.patch(
        f"/api/tasks/{task['id']}/subtasks/{sub_id}",
        json={"is_completed": True},
    )
    assert sub_res.status_code == 200
    assert sub_res.json()["is_completed"] is True

    # Add another subtask
    new_sub = client.post(
        f"/api/tasks/{task['id']}/subtasks", json={"title": "Verify WAL"}
    )
    assert new_sub.status_code == 201

    # Move task to tomorrow (drag-and-drop reschedule)
    move_res = client.patch(
        f"/api/tasks/{task['id']}/move", json={"due_date": tomorrow_iso}
    )
    assert move_res.status_code == 200
    assert move_res.json()["due_date"] == tomorrow_iso

    # Search filter
    search_res = client.get("/api/tasks", params={"q": "SQLite migration"})
    assert search_res.status_code == 200
    assert any(t["id"] == task["id"] for t in search_res.json())

    # Toggle completion & undo
    toggle_res = client.post(f"/api/tasks/{task['id']}/toggle")
    assert toggle_res.status_code == 200
    assert toggle_res.json()["task"]["is_completed"] is True

    undo_res = client.patch(f"/api/tasks/{task['id']}", json={"is_completed": False})
    assert undo_res.status_code == 200
    assert undo_res.json()["is_completed"] is False

    # Delete task
    assert client.delete(f"/api/tasks/{task['id']}").status_code == 204
    assert client.get(f"/api/tasks/{task['id']}").status_code == 404


def test_recurring_task_advances_due_date(client: TestClient):
    today_iso = date.today().isoformat()
    expected_next = (date.today() + timedelta(days=7)).isoformat()

    created = client.post(
        "/api/tasks",
        json={
            "title": "Weekly planning review",
            "due_date": today_iso,
            "priority": 2,
            "recurrence": "weekly",
            "subtasks": ["Check metrics"],
        },
    ).json()

    # Complete subtask first
    sub_id = created["subtasks"][0]["id"]
    client.patch(
        f"/api/tasks/{created['id']}/subtasks/{sub_id}",
        json={"is_completed": True},
    )

    # Toggling a recurring task advances due_date and resets subtasks
    res = client.post(f"/api/tasks/{created['id']}/toggle")
    assert res.status_code == 200
    body = res.json()
    assert body["recurring_advanced"] is True
    assert body["previous_due_date"] == today_iso
    assert body["task"]["due_date"] == expected_next
    assert body["task"]["is_completed"] is False
    assert body["task"]["subtasks"][0]["is_completed"] is False


def test_invalid_date_rejected(client: TestClient):
    res = client.post(
        "/api/tasks",
        json={"title": "Bad date task", "due_date": "2026-99-99"},
    )
    assert res.status_code == 422
