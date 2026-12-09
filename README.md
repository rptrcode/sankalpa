# ಸಂಕಲ್ಪ (Sankalpa) Todo

**ಸಂಕಲ್ಪ (Sankalpa)** — a Todoist-inspired dark-mode task manager built with **FastAPI**, **SQLite**, and a clean vanilla HTML/CSS/JS frontend.

![Sankalpa Todo — Upcoming Board View](./sankalpa.png)

## Features

- **Upcoming Board & List Views:** Horizontally scrollable day-by-day Kanban columns (`Today`, `Tomorrow`, upcoming days, and `Overdue`) with a **Display** popover to toggle Board/List layout, filter by priority, or show completed tasks.
- **Drag-and-Drop Rescheduling:** Drag task cards between day columns in the Upcoming board to reschedule them immediately in SQLite.
- **Sidebar Navigation:** Collapsible left sidebar with `+ Add task`, `Search` (`Ctrl/Cmd + K`), `Inbox`, `Today`, `Upcoming`, `Filters & Labels`, `Completed`, `Favorites`, and color-coded `My Projects` with live counts.
- **Rich Tasks:** Priority rings (`P1` red, `P2` amber, `P3` blue, `P4` gray), subtasks (`0/1` progress indicator), labels, projects, recurring schedules (`daily`, `weekly`, `monthly`), and undo toast on completion.
- **SQLite Persistence:** Stored locally in `sankalpa.db` with WAL mode and foreign key constraints. On first run with an empty database, sample projects, labels, and tasks are seeded automatically.

## Screenshots

| Today View | Task Editor & Subtasks |
| :---: | :---: |
| ![Today View](./sankalpa3.png) | ![Task Editor and Subtasks](./sankalpa4.png) |

| Project View | Filters & Labels |
| :---: | :---: |
| ![Project View](./sankalpa1.png) | ![Filters and Labels View](./sankalpa2.png) |

## Setup & Running Locally

```bash
# 1. Create and activate a virtual environment
python3 -m venv .venv
source .venv/bin/activate

# 2. Install dependencies
pip install -r requirements.txt

# 3. (Optional) Configure environment variables
# See .env.example for available options (HOST, PORT, SANKALPA_DB_PATH)
cp .env.example .env

# 4. Start the FastAPI server (defaults to 0.0.0.0:8269 for local + LAN access)
python -m app.main
# or directly via uvicorn:
uvicorn app.main:app --reload --host 0.0.0.0 --port 8269
```

Then open **http://127.0.0.1:8269** (or `http://<your-lan-ip>:8269` on your local network) in your browser.
API docs are also available at **http://127.0.0.1:8269/docs**.

## Configuration

| Variable | Default | Description |
| --- | --- | --- |
| `HOST` | `0.0.0.0` | Bind address for the Uvicorn server |
| `PORT` | `8269` | Port for the Uvicorn server |
| `SANKALPA_DB_PATH` | `./sankalpa.db` | Path to the SQLite database file |

## Running Tests

```bash
pytest
```
