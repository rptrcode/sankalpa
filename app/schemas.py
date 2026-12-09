from __future__ import annotations

from typing import Literal, Optional
from pydantic import BaseModel, Field, field_validator


RecurrenceType = Literal["none", "daily", "weekly", "monthly"]


def _validate_iso_date(value: Optional[str]) -> Optional[str]:
    if value is None or value == "":
        return None
    parts = value.split("-")
    if len(parts) != 3 or not all(p.isdigit() for p in parts):
        raise ValueError("due_date must be in YYYY-MM-DD format")
    year, month, day = int(parts[0]), int(parts[1]), int(parts[2])
    from datetime import date

    date(year, month, day)  # validates calendar date
    return f"{year:04d}-{month:02d}-{day:02d}"


class ProjectCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=80)
    color: str = Field(default="#38bdf8", max_length=20)
    is_favorite: bool = False
    is_shared: bool = False


class ProjectUpdate(BaseModel):
    name: Optional[str] = Field(default=None, min_length=1, max_length=80)
    color: Optional[str] = Field(default=None, max_length=20)
    is_favorite: Optional[bool] = None
    is_shared: Optional[bool] = None
    sort_order: Optional[int] = None


class ProjectOut(BaseModel):
    id: int
    name: str
    color: str
    is_favorite: bool
    is_shared: bool
    sort_order: int
    task_count: int = 0
    created_at: str


class LabelCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=50)
    color: str = Field(default="#c084fc", max_length=20)
    is_favorite: bool = False


class LabelUpdate(BaseModel):
    name: Optional[str] = Field(default=None, min_length=1, max_length=50)
    color: Optional[str] = Field(default=None, max_length=20)
    is_favorite: Optional[bool] = None


class LabelOut(BaseModel):
    id: int
    name: str
    color: str
    is_favorite: bool
    task_count: int = 0
    created_at: str


class SubtaskCreate(BaseModel):
    title: str = Field(..., min_length=1, max_length=200)


class SubtaskUpdate(BaseModel):
    title: Optional[str] = Field(default=None, min_length=1, max_length=200)
    is_completed: Optional[bool] = None
    position: Optional[int] = None


class SubtaskOut(BaseModel):
    id: int
    task_id: int
    title: str
    is_completed: bool
    position: int


class TaskCreate(BaseModel):
    title: str = Field(..., min_length=1, max_length=300)
    description: str = Field(default="", max_length=4000)
    due_date: Optional[str] = None
    priority: int = Field(default=4, ge=1, le=4)
    project_id: Optional[int] = None
    label_ids: list[int] = Field(default_factory=list)
    recurrence: RecurrenceType = "none"
    subtasks: list[str] = Field(default_factory=list)

    @field_validator("due_date")
    @classmethod
    def check_due_date(cls, v: Optional[str]) -> Optional[str]:
        return _validate_iso_date(v)


class TaskUpdate(BaseModel):
    title: Optional[str] = Field(default=None, min_length=1, max_length=300)
    description: Optional[str] = Field(default=None, max_length=4000)
    due_date: Optional[str] = None
    clear_due_date: bool = False
    priority: Optional[int] = Field(default=None, ge=1, le=4)
    project_id: Optional[int] = None
    clear_project: bool = False
    label_ids: Optional[list[int]] = None
    is_completed: Optional[bool] = None
    recurrence: Optional[RecurrenceType] = None
    position: Optional[int] = None

    @field_validator("due_date")
    @classmethod
    def check_due_date(cls, v: Optional[str]) -> Optional[str]:
        return _validate_iso_date(v)


class TaskMove(BaseModel):
    due_date: Optional[str] = None
    clear_due_date: bool = False
    position: Optional[int] = None
    project_id: Optional[int] = None

    @field_validator("due_date")
    @classmethod
    def check_due_date(cls, v: Optional[str]) -> Optional[str]:
        return _validate_iso_date(v)


class TaskToggleRequest(BaseModel):
    force_complete: bool = False


class TaskOut(BaseModel):
    id: int
    title: str
    description: str
    due_date: Optional[str]
    priority: int
    project_id: Optional[int]
    is_completed: bool
    completed_at: Optional[str]
    recurrence: RecurrenceType
    position: int
    created_at: str
    updated_at: str
    label_ids: list[int] = Field(default_factory=list)
    subtasks: list[SubtaskOut] = Field(default_factory=list)


class TaskToggleOut(BaseModel):
    task: TaskOut
    recurring_advanced: bool = False
    previous_due_date: Optional[str] = None


class SidebarCounts(BaseModel):
    inbox: int
    today: int
    upcoming: int
    overdue: int
    completed: int


class BootstrapOut(BaseModel):
    today: str
    projects: list[ProjectOut]
    labels: list[LabelOut]
    tasks: list[TaskOut]
    counts: SidebarCounts
