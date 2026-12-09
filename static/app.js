/* Sankalpa Todo — Frontend Client */

const COLOR_PALETTE = [
  "#ec4899",
  "#e0565b",
  "#f59e0b",
  "#22c55e",
  "#14b8a6",
  "#38bdf8",
  "#6366f1",
  "#a855f7",
  "#94a3b8",
];

const state = {
  today: "",
  projects: [],
  labels: [],
  tasks: [],
  counts: { inbox: 0, today: 0, upcoming: 0, overdue: 0, completed: 0 },

  activeView: "upcoming", // upcoming | today | inbox | filters | completed | project | label | priority
  activeProjectId: null,
  activeLabelId: null,
  activePriorityView: null,

  layout: "board", // board | list
  priorityFilter: "all", // all | 1 | 2 | 3 | 4
  showCompleted: false,
  upcomingOffsetDays: 0,
  inlineComposerKey: null, // ISO date string or "list"
  draggedTaskId: null,

  // Modal state
  editingTaskId: null,
  modalSelectedLabelIds: new Set(),
  modalDraftSubtasks: [], // used while creating a new task
  selectedProjectColor: COLOR_PALETTE[0],
  selectedLabelColor: "#c084fc",

  toastTimer: null,
  undoAction: null,
};

// ---------------------------------------------------------------------------
// API Helpers
// ---------------------------------------------------------------------------

async function api(path, options = {}) {
  const opts = {
    headers: { "Content-Type": "application/json" },
    ...options,
  };
  if (opts.body && typeof opts.body !== "string") {
    opts.body = JSON.stringify(opts.body);
  }
  const res = await fetch(path, opts);
  if (!res.ok) {
    let msg = `Request failed (${res.status})`;
    try {
      const err = await res.json();
      if (err.detail) {
        msg = typeof err.detail === "string" ? err.detail : JSON.stringify(err.detail);
      }
    } catch (_) {}
    throw new Error(msg);
  }
  if (res.status === 204) return null;
  return res.json();
}

async function refreshData() {
  const data = await api("/api/bootstrap?include_completed=true");
  state.today = data.today;
  state.projects = data.projects;
  state.labels = data.labels;
  state.tasks = data.tasks;
  state.counts = data.counts;
  renderAll();
}

// ---------------------------------------------------------------------------
// Date Utilities (Timezone-safe local YYYY-MM-DD math)
// ---------------------------------------------------------------------------

function parseIsoDate(iso) {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, m - 1, d);
}

function toIsoDate(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function addDays(iso, delta) {
  const d = parseIsoDate(iso);
  d.setDate(d.getDate() + delta);
  return toIsoDate(d);
}

function diffDays(fromIso, toIso) {
  const a = parseIsoDate(fromIso);
  const b = parseIsoDate(toIso);
  return Math.round((b - a) / 86400000);
}

function formatDayColumnHeader(iso) {
  const d = parseIsoDate(iso);
  const dayNum = d.getDate();
  const monthShort = d.toLocaleDateString(undefined, { month: "short" });
  const delta = diffDays(state.today, iso);

  let suffix;
  if (delta === 0) suffix = "Today";
  else if (delta === 1) suffix = "Tomorrow";
  else if (delta === -1) suffix = "Yesterday";
  else suffix = d.toLocaleDateString(undefined, { weekday: "long" });

  return `${dayNum} ${monthShort} - ${suffix}`;
}

function formatMonthYear(iso) {
  const d = parseIsoDate(iso);
  return d.toLocaleDateString(undefined, { month: "long", year: "numeric" });
}

function formatShortDue(iso) {
  if (!iso) return "";
  const delta = diffDays(state.today, iso);
  if (delta === 0) return "Today";
  if (delta === 1) return "Tomorrow";
  if (delta === -1) return "Yesterday";
  const d = parseIsoDate(iso);
  return d.toLocaleDateString(undefined, { day: "numeric", month: "short" });
}

// ---------------------------------------------------------------------------
// Helpers & SVG Templates
// ---------------------------------------------------------------------------

function escapeHtml(str) {
  return String(str ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function getProject(id) {
  return state.projects.find((p) => p.id === id) || null;
}

function getLabel(id) {
  return state.labels.find((l) => l.id === id) || null;
}

function iconCheck() {
  return `<svg viewBox="0 0 12 12" fill="none"><path d="M2.3 6.2l2.4 2.5L9.7 3.5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
}

function iconSubtasks() {
  return `<svg viewBox="0 0 16 16" fill="none"><path d="M4 3v6a2 2 0 002 2h6M4 7h4" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/><circle cx="12" cy="11" r="1.4" stroke="currentColor" stroke-width="1.3"/><circle cx="10" cy="7" r="1.4" stroke="currentColor" stroke-width="1.3"/></svg>`;
}

function iconRecur() {
  return `<svg viewBox="0 0 16 16" fill="none"><path d="M12.5 5.5A4.8 4.8 0 004 5M3.5 10.5a4.8 4.8 0 008.5.5" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/><path d="M11 3.5l1.8 2-2.2.8M5 12.5l-1.8-2 2.2-.8" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
}

function iconTag() {
  return `<svg viewBox="0 0 16 16" fill="none"><path d="M2.5 8.2V3.5a1 1 0 011-1h4.7a1 1 0 01.7.3l4.6 4.6a1 1 0 010 1.4l-4.2 4.2a1 1 0 01-1.4 0L2.8 8.9a1 1 0 01-.3-.7z" stroke="currentColor" stroke-width="1.3"/><circle cx="5.8" cy="5.8" r="0.9" fill="currentColor"/></svg>`;
}

function iconPeople() {
  return `<svg class="shared-badge" viewBox="0 0 16 16" fill="none" title="Shared project"><circle cx="6" cy="5.5" r="2" stroke="currentColor" stroke-width="1.3"/><path d="M2.5 12.5c.3-2 1.8-3 3.5-3s3.2 1 3.5 3" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/><circle cx="11" cy="6.2" r="1.5" stroke="currentColor" stroke-width="1.2"/><path d="M10.5 9.8c1.3.2 2.5 1 2.8 2.7" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"/></svg>`;
}

function iconDroplet(color) {
  return `<svg class="icon-xs" style="color:${escapeHtml(color)}" viewBox="0 0 16 16" fill="none"><path d="M8 2.2S3.8 7 3.8 10a4.2 4.2 0 108.4 0C12.2 7 8 2.2 8 2.2z" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/></svg>`;
}

function showToast(message, undoFn = null) {
  const toast = document.getElementById("toast");
  const msgEl = document.getElementById("toastMessage");
  const undoBtn = document.getElementById("toastUndoBtn");

  msgEl.textContent = message;
  state.undoAction = undoFn;
  undoBtn.classList.toggle("hidden", !undoFn);
  toast.classList.remove("hidden");

  if (state.toastTimer) clearTimeout(state.toastTimer);
  state.toastTimer = setTimeout(() => {
    toast.classList.add("hidden");
    state.undoAction = null;
  }, 5500);
}

// ---------------------------------------------------------------------------
// Filtering & View Helpers
// ---------------------------------------------------------------------------

function filterByGlobalControls(tasks, { ignoreCompletedFlag = false } = {}) {
  return tasks.filter((t) => {
    if (!ignoreCompletedFlag && !state.showCompleted && t.is_completed) {
      return false;
    }
    if (state.priorityFilter !== "all" && t.priority !== Number(state.priorityFilter)) {
      return false;
    }
    return true;
  });
}

function sortTasks(tasks) {
  return [...tasks].sort((a, b) => {
    if (a.is_completed !== b.is_completed) return a.is_completed ? 1 : -1;
    if (a.priority !== b.priority) return a.priority - b.priority;
    if (a.position !== b.position) return a.position - b.position;
    return a.id - b.id;
  });
}

// ---------------------------------------------------------------------------
// Rendering: Sidebar & Header
// ---------------------------------------------------------------------------

function renderSidebar() {
  // Update Today calendar icon day number
  if (state.today) {
    document.getElementById("todayIconNum").textContent = parseIsoDate(state.today).getDate();
  }

  document.getElementById("countInbox").textContent = state.counts.inbox || "";
  document.getElementById("countToday").textContent = state.counts.today || "";
  document.getElementById("countUpcoming").textContent = "";
  document.getElementById("countCompleted").textContent = state.counts.completed || "";
  document.getElementById("notifDot").classList.toggle("hidden", state.counts.overdue === 0);

  const activeCount = state.tasks.filter((t) => !t.is_completed).length;
  const statsEl = document.getElementById("profileMenuStats");
  if (statsEl) {
    statsEl.textContent = `${activeCount} active · ${state.counts.completed} completed`;
  }

  // Active state on primary nav
  document.querySelectorAll(".nav-item[data-view]").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.view === state.activeView);
  });

  // Favorites list (favorite projects + favorite labels)
  const favProjects = state.projects.filter((p) => p.is_favorite);
  const favLabels = state.labels.filter((l) => l.is_favorite);
  const favSection = document.getElementById("favoritesSection");
  const favList = document.getElementById("favoritesList");

  if (favProjects.length === 0 && favLabels.length === 0) {
    favSection.classList.add("hidden");
  } else {
    favSection.classList.remove("hidden");
    const items = [];
    for (const p of favProjects) {
      const active = state.activeView === "project" && state.activeProjectId === p.id;
      items.push(`
        <button class="sidebar-entity ${active ? "active" : ""}" data-open-project="${p.id}" type="button">
          <span class="hash-icon" style="color:${escapeHtml(p.color)}">#</span>
          <span class="nav-label">${escapeHtml(p.name)}</span>
          ${p.is_shared ? iconPeople() : ""}
          <span class="nav-count">${p.task_count || ""}</span>
        </button>
      `);
    }
    for (const l of favLabels) {
      const active = state.activeView === "label" && state.activeLabelId === l.id;
      items.push(`
        <button class="sidebar-entity ${active ? "active" : ""}" data-open-label="${l.id}" type="button">
          <span class="hash-icon">${iconDroplet(l.color)}</span>
          <span class="nav-label">${escapeHtml(l.name)}</span>
          <span class="nav-count">${l.task_count || ""}</span>
        </button>
      `);
    }
    favList.innerHTML = items.join("");
  }

  // My Projects list
  document.getElementById("projectUsageBadge").textContent = `${state.projects.length}`;
  const projList = document.getElementById("projectsList");
  projList.innerHTML = state.projects
    .map((p) => {
      const active = state.activeView === "project" && state.activeProjectId === p.id;
      return `
        <div class="sidebar-entity ${active ? "active" : ""}" data-open-project="${p.id}" role="button" tabindex="0">
          <span class="hash-icon" style="color:${escapeHtml(p.color)}">#</span>
          <span class="nav-label">${escapeHtml(p.name)}</span>
          ${p.is_shared ? iconPeople() : ""}
          <span class="nav-count">${p.task_count || ""}</span>
          <span class="entity-actions">
            <button class="icon-btn-xs" data-fav-project="${p.id}" title="${p.is_favorite ? "Remove from Favorites" : "Add to Favorites"}" type="button">
              ${p.is_favorite ? "★" : "☆"}
            </button>
            <button class="icon-btn-xs" data-del-project="${p.id}" title="Delete project" type="button">×</button>
          </span>
        </div>
      `;
    })
    .join("");
}

function renderHeader() {
  const titleEl = document.getElementById("viewTitle");
  const actionsEl = document.getElementById("viewActions");
  const upcomingControls = document.getElementById("upcomingControls");
  const crumbEl = document.getElementById("topbarCrumb");
  const displayLabel = document.getElementById("displayBtnLabel");

  displayLabel.textContent = `Display: ${state.layout === "board" ? "Board" : "List"}`;
  upcomingControls.classList.toggle("hidden", state.activeView !== "upcoming");
  actionsEl.innerHTML = "";
  crumbEl.textContent = "";

  if (state.activeView === "upcoming") {
    titleEl.textContent = "Upcoming";
    const startIso = addDays(state.today, state.upcomingOffsetDays);
    document.getElementById("monthLabel").textContent = formatMonthYear(startIso);
    document.getElementById("jumpDateInput").value = startIso;
    document.title = "ಸಂಕಲ್ಪ (Sankalpa) — Upcoming";
  } else if (state.activeView === "today") {
    titleEl.textContent = "Today";
    crumbEl.textContent = formatDayColumnHeader(state.today);
    document.title = "ಸಂಕಲ್ಪ (Sankalpa) — Today";
  } else if (state.activeView === "inbox") {
    titleEl.textContent = "Inbox";
    document.title = "ಸಂಕಲ್ಪ (Sankalpa) — Inbox";
  } else if (state.activeView === "filters") {
    titleEl.textContent = "Filters & Labels";
    actionsEl.innerHTML = `<button class="btn-secondary" id="openNewLabelBtn" type="button">+ New label</button>`;
    document.title = "ಸಂಕಲ್ಪ (Sankalpa) — Filters & Labels";
  } else if (state.activeView === "completed") {
    titleEl.textContent = "Completed";
    document.title = "ಸಂಕಲ್ಪ (Sankalpa) — Completed";
  } else if (state.activeView === "project") {
    const proj = getProject(state.activeProjectId);
    if (proj) {
      titleEl.innerHTML = `<span style="color:${escapeHtml(proj.color)}">#</span> ${escapeHtml(proj.name)}`;
      crumbEl.textContent = "My Projects";
      actionsEl.innerHTML = `
        <button class="btn-secondary" id="toggleProjectFavHeaderBtn" type="button">
          ${proj.is_favorite ? "★ Favorited" : "☆ Favorite"}
        </button>
      `;
      document.title = `ಸಂಕಲ್ಪ (Sankalpa) — #${proj.name}`;
    } else {
      state.activeView = "upcoming";
      renderHeader();
    }
  } else if (state.activeView === "label") {
    const lbl = getLabel(state.activeLabelId);
    if (lbl) {
      titleEl.innerHTML = `<span style="color:${escapeHtml(lbl.color)}">@</span> ${escapeHtml(lbl.name)}`;
      crumbEl.textContent = "Labels";
      document.title = `ಸಂಕಲ್ಪ (Sankalpa) — @${lbl.name}`;
    } else {
      state.activeView = "filters";
      renderHeader();
    }
  } else if (state.activeView === "priority") {
    const names = { 1: "Priority 1 (Urgent)", 2: "Priority 2 (High)", 3: "Priority 3 (Medium)", 4: "Priority 4 (Normal)" };
    titleEl.textContent = names[state.activePriorityView] || "Priority";
    crumbEl.textContent = "Filters";
    document.title = `ಸಂಕಲ್ಪ (Sankalpa) — P${state.activePriorityView}`;
  }

  // Sync display popover buttons
  document.querySelectorAll(".seg-btn[data-layout]").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.layout === state.layout);
  });
  document.querySelectorAll("#priorityFilterRow .pill-btn").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.priority === String(state.priorityFilter));
  });
  document.getElementById("showCompletedToggle").checked = state.showCompleted;
}

// ---------------------------------------------------------------------------
// Rendering: Task Card
// ---------------------------------------------------------------------------

function renderTaskCard(task, { showDue = false } = {}) {
  const proj = task.project_id ? getProject(task.project_id) : null;
  const labels = task.label_ids.map(getLabel).filter(Boolean);
  const subTotal = task.subtasks.length;
  const subDone = task.subtasks.filter((s) => s.is_completed).length;

  const metaParts = [];

  if (subTotal > 0) {
    metaParts.push(`<span class="meta-item" title="Subtasks">${iconSubtasks()}<span>${subDone}/${subTotal}</span></span>`);
  }

  if (showDue && task.due_date) {
    const isOverdue = !task.is_completed && task.due_date < state.today;
    const isToday = task.due_date === state.today;
    const cls = isOverdue ? "overdue" : isToday ? "today" : "";
    metaParts.push(`<span class="meta-item meta-due ${cls}">${escapeHtml(formatShortDue(task.due_date))}</span>`);
  }

  if (task.recurrence && task.recurrence !== "none") {
    metaParts.push(`<span class="meta-item" title="Repeats ${escapeHtml(task.recurrence)}">${iconRecur()}</span>`);
  }

  for (const lbl of labels) {
    metaParts.push(
      `<span class="meta-label" style="color:${escapeHtml(lbl.color)}">${iconTag()}<span>${escapeHtml(lbl.name)}</span></span>`
    );
  }

  if (proj) {
    metaParts.push(
      `<span class="meta-project"><span class="hash" style="color:${escapeHtml(proj.color)}">#</span><span>${escapeHtml(proj.name)}</span></span>`
    );
  } else {
    metaParts.push(`<span class="meta-project"><span class="muted">Inbox</span></span>`);
  }

  return `
    <article
      class="task-card ${task.is_completed ? "completed" : ""}"
      data-task-id="${task.id}"
      draggable="true"
    >
      <button
        class="task-check p${task.priority} ${task.is_completed ? "checked" : ""}"
        data-toggle-task="${task.id}"
        type="button"
        title="${task.is_completed ? "Mark incomplete" : "Complete task"}"
        aria-label="Toggle task completion"
      >
        ${iconCheck()}
      </button>
      <div class="task-body">
        <div class="task-title">${escapeHtml(task.title)}</div>
        ${metaParts.length ? `<div class="task-meta">${metaParts.join("")}</div>` : ""}
      </div>
    </article>
  `;
}

function renderInlineComposer(composerKey, { defaultDate = "", defaultProjectId = null } = {}) {
  const projectOptions = [
    `<option value="">Inbox</option>`,
    ...state.projects.map(
      (p) =>
        `<option value="${p.id}" ${Number(defaultProjectId) === p.id ? "selected" : ""}># ${escapeHtml(p.name)}</option>`
    ),
  ].join("");

  return `
    <form class="inline-composer" data-inline-form="${escapeHtml(composerKey)}" data-default-date="${escapeHtml(defaultDate)}">
      <input type="text" name="title" placeholder="Task name..." required autocomplete="off" autofocus />
      <div class="inline-composer-controls">
        <div class="inline-selects">
          <select name="priority" class="inline-select" aria-label="Priority">
            <option value="1">P1</option>
            <option value="2">P2</option>
            <option value="3">P3</option>
            <option value="4" selected>P4</option>
          </select>
          <select name="project_id" class="inline-select" aria-label="Project">
            ${projectOptions}
          </select>
        </div>
        <div class="inline-btns">
          <button type="button" class="btn-ghost btn-sm" data-cancel-inline="1">Cancel</button>
          <button type="submit" class="btn-primary btn-sm">Add</button>
        </div>
      </div>
    </form>
  `;
}

// ---------------------------------------------------------------------------
// Rendering: Views
// ---------------------------------------------------------------------------

function renderUpcomingBoard() {
  const visibleTasks = filterByGlobalControls(state.tasks);
  const columnsHtml = [];

  // Overdue column if there are overdue incomplete tasks
  const overdueTasks = sortTasks(
    visibleTasks.filter((t) => !t.is_completed && t.due_date && t.due_date < state.today)
  );
  if (overdueTasks.length > 0 && state.upcomingOffsetDays === 0) {
    columnsHtml.push(`
      <section class="day-column" data-drop-date="${escapeHtml(state.today)}">
        <div class="column-header">
          <div class="column-title-wrap">
            <span class="column-title overdue-title">Overdue</span>
            <span class="column-count">${overdueTasks.length}</span>
          </div>
          <button class="reschedule-link" id="rescheduleOverdueBtn" type="button">Reschedule</button>
        </div>
        <div class="column-cards">
          ${overdueTasks.map((t) => renderTaskCard(t, { showDue: true })).join("")}
        </div>
      </section>
    `);
  }

  // 10 consecutive daily columns starting at today + offset
  const startIso = addDays(state.today, state.upcomingOffsetDays);
  const numDays = 10;

  for (let i = 0; i < numDays; i++) {
    const colIso = addDays(startIso, i);
    const colTasks = sortTasks(visibleTasks.filter((t) => t.due_date === colIso));
    const activeCount = colTasks.filter((t) => !t.is_completed).length;

    const composerOpen = state.inlineComposerKey === colIso;
    const footerHtml = composerOpen
      ? renderInlineComposer(colIso, { defaultDate: colIso })
      : `
        <button class="column-add-btn" data-open-inline="${escapeHtml(colIso)}" type="button">
          <span class="column-add-plus">+</span>
          <span>Add task</span>
        </button>
      `;

    columnsHtml.push(`
      <section class="day-column" data-drop-date="${escapeHtml(colIso)}">
        <div class="column-header">
          <div class="column-title-wrap">
            <span class="column-title">${escapeHtml(formatDayColumnHeader(colIso))}</span>
            <span class="column-count">${activeCount > 0 ? activeCount : ""}</span>
          </div>
        </div>
        <div class="column-cards">
          ${colTasks.map((t) => renderTaskCard(t, { showDue: false })).join("")}
        </div>
        ${footerHtml}
      </section>
    `);
  }

  return `<div class="board-columns">${columnsHtml.join("")}</div>`;
}

function renderUpcomingList() {
  const visibleTasks = filterByGlobalControls(state.tasks);
  const groups = [];

  const overdue = sortTasks(
    visibleTasks.filter((t) => !t.is_completed && t.due_date && t.due_date < state.today)
  );
  if (overdue.length) {
    groups.push({
      key: "overdue",
      title: "Overdue",
      isOverdue: true,
      date: state.today,
      tasks: overdue,
    });
  }

  const startIso = addDays(state.today, state.upcomingOffsetDays);
  for (let i = 0; i < 10; i++) {
    const iso = addDays(startIso, i);
    const list = sortTasks(visibleTasks.filter((t) => t.due_date === iso));
    groups.push({
      key: iso,
      title: formatDayColumnHeader(iso),
      isOverdue: false,
      date: iso,
      tasks: list,
    });
  }

  return `
    <div class="list-container">
      ${groups
        .map((g) => {
          const composerOpen = state.inlineComposerKey === g.key;
          return `
            <section>
              <div class="list-group-header">
                <span class="list-group-title ${g.isOverdue ? "overdue-title" : ""}">${escapeHtml(g.title)} <span class="column-count">${g.tasks.length || ""}</span></span>
              </div>
              <div class="list-group-items">
                ${g.tasks.map((t) => renderTaskCard(t, { showDue: g.isOverdue })).join("")}
              </div>
              ${
                composerOpen
                  ? renderInlineComposer(g.key, { defaultDate: g.date })
                  : `<button class="column-add-btn" data-open-inline="${escapeHtml(g.key)}" type="button"><span class="column-add-plus">+</span><span>Add task</span></button>`
              }
            </section>
          `;
        })
        .join("")}
    </div>
  `;
}

function renderSimpleListView(tasks, { defaultDate = "", defaultProjectId = null, showDue = true, emptyTitle = "All clear", emptySubtitle = "Add a task to get started." } = {}) {
  const sorted = sortTasks(tasks);
  const composerOpen = state.inlineComposerKey === "list";

  return `
    <div class="list-container">
      ${
        sorted.length === 0
          ? `<div class="empty-state"><h3>${escapeHtml(emptyTitle)}</h3><p>${escapeHtml(emptySubtitle)}</p></div>`
          : `<div class="list-group-items">${sorted.map((t) => renderTaskCard(t, { showDue })).join("")}</div>`
      }
      ${
        state.activeView !== "completed"
          ? composerOpen
            ? renderInlineComposer("list", { defaultDate, defaultProjectId })
            : `<button class="column-add-btn" data-open-inline="list" type="button"><span class="column-add-plus">+</span><span>Add task</span></button>`
          : ""
      }
    </div>
  `;
}

function renderFiltersAndLabels() {
  const priorities = [
    { p: 1, name: "Priority 1 — Urgent", color: "#e55353" },
    { p: 2, name: "Priority 2 — High", color: "#f0a136" },
    { p: 3, name: "Priority 3 — Medium", color: "#4a90e2" },
    { p: 4, name: "Priority 4 — Normal", color: "#808ca6" },
  ];

  const priorityCards = priorities
    .map((item) => {
      const count = state.tasks.filter((t) => !t.is_completed && t.priority === item.p).length;
      return `
        <button class="filter-card" data-open-priority="${item.p}" type="button">
          <span class="filter-card-left">
            <span class="filter-dot" style="background:${item.color}"></span>
            <span>${escapeHtml(item.name)}</span>
          </span>
          <span class="nav-count">${count}</span>
        </button>
      `;
    })
    .join("");

  const labelCards = state.labels
    .map(
      (l) => `
      <div class="filter-card" data-open-label="${l.id}" role="button" tabindex="0">
        <span class="filter-card-left">
          <span style="color:${escapeHtml(l.color)}">${iconTag()}</span>
          <span>${escapeHtml(l.name)}</span>
        </span>
        <span class="filter-card-right">
          <span class="nav-count">${l.task_count}</span>
          <button class="icon-btn-xs" data-fav-label="${l.id}" title="Toggle Favorite" type="button">${l.is_favorite ? "★" : "☆"}</button>
          <button class="icon-btn-xs" data-del-label="${l.id}" title="Delete label" type="button">×</button>
        </span>
      </div>
    `
    )
    .join("");

  return `
    <div class="filters-section">
      <div class="filters-heading-row">
        <h2 class="filters-heading">Priority Filters</h2>
      </div>
      <div class="cards-grid">${priorityCards}</div>
    </div>

    <div class="filters-section">
      <div class="filters-heading-row">
        <h2 class="filters-heading">Labels (${state.labels.length})</h2>
      </div>
      <div class="cards-grid">
        ${labelCards || `<p class="muted">No labels yet. Click "+ New label" to create one.</p>`}
      </div>
    </div>
  `;
}

function renderWorkspace() {
  const ws = document.getElementById("workspace");

  if (state.activeView === "upcoming") {
    ws.innerHTML = state.layout === "board" ? renderUpcomingBoard() : renderUpcomingList();
  } else if (state.activeView === "today") {
    const tasks = filterByGlobalControls(
      state.tasks.filter((t) => t.due_date && t.due_date <= state.today)
    );
    ws.innerHTML = renderSimpleListView(tasks, {
      defaultDate: state.today,
      showDue: true,
      emptyTitle: "Nothing due today",
      emptySubtitle: "Enjoy your day or add a new task below.",
    });
  } else if (state.activeView === "inbox") {
    const tasks = filterByGlobalControls(
      state.tasks.filter((t) => t.project_id === null)
    );
    ws.innerHTML = renderSimpleListView(tasks, {
      defaultDate: "",
      defaultProjectId: null,
      showDue: true,
      emptyTitle: "Inbox zero",
      emptySubtitle: "Capture uncategorized ideas and tasks here.",
    });
  } else if (state.activeView === "completed") {
    const tasks = filterByGlobalControls(
      state.tasks.filter((t) => t.is_completed),
      { ignoreCompletedFlag: true }
    );
    ws.innerHTML = renderSimpleListView(tasks, {
      showDue: true,
      emptyTitle: "No completed tasks yet",
      emptySubtitle: "Check off tasks to track your progress.",
    });
  } else if (state.activeView === "filters") {
    ws.innerHTML = renderFiltersAndLabels();
  } else if (state.activeView === "project") {
    const tasks = filterByGlobalControls(
      state.tasks.filter((t) => t.project_id === state.activeProjectId)
    );
    ws.innerHTML = renderSimpleListView(tasks, {
      defaultProjectId: state.activeProjectId,
      showDue: true,
      emptyTitle: "No tasks in this project",
      emptySubtitle: "Add tasks to start planning this project.",
    });
  } else if (state.activeView === "label") {
    const tasks = filterByGlobalControls(
      state.tasks.filter((t) => t.label_ids.includes(state.activeLabelId))
    );
    ws.innerHTML = renderSimpleListView(tasks, {
      showDue: true,
      emptyTitle: "No tasks with this label",
      emptySubtitle: "Attach this label to any task from the editor.",
    });
  } else if (state.activeView === "priority") {
    const tasks = filterByGlobalControls(
      state.tasks.filter((t) => t.priority === state.activePriorityView)
    );
    ws.innerHTML = renderSimpleListView(tasks, {
      showDue: true,
      emptyTitle: `No Priority ${state.activePriorityView} tasks`,
      emptySubtitle: "All clear at this priority level.",
    });
  }

  // Focus inline composer input if open
  const inlineInput = ws.querySelector(".inline-composer input[name='title']");
  if (inlineInput) inlineInput.focus();
}

function renderAll() {
  renderSidebar();
  renderHeader();
  renderWorkspace();
}

// ---------------------------------------------------------------------------
// Task Modal (Create & Edit)
// ---------------------------------------------------------------------------

function populateProjectDropdown(selectedId) {
  const select = document.getElementById("taskProjectInput");
  select.innerHTML = [
    `<option value="">Inbox</option>`,
    ...state.projects.map(
      (p) =>
        `<option value="${p.id}" ${Number(selectedId) === p.id ? "selected" : ""}># ${escapeHtml(p.name)}</option>`
    ),
  ].join("");
}

function renderModalLabels() {
  const container = document.getElementById("taskLabelPicker");
  if (state.labels.length === 0) {
    container.innerHTML = `<span class="muted">No labels yet</span>`;
    return;
  }
  container.innerHTML = state.labels
    .map((l) => {
      const selected = state.modalSelectedLabelIds.has(l.id);
      return `
        <button
          type="button"
          class="label-chip-btn ${selected ? "selected" : ""}"
          data-modal-label="${l.id}"
          style="color:${selected ? escapeHtml(l.color) : ""}"
        >
          ${iconTag()}
          <span>${escapeHtml(l.name)}</span>
        </button>
      `;
    })
    .join("");
}

function renderModalSubtasks() {
  const list = document.getElementById("modalSubtaskList");
  if (state.editingTaskId) {
    const task = state.tasks.find((t) => t.id === state.editingTaskId);
    const subtasks = task ? task.subtasks : [];
    list.innerHTML = subtasks
      .map(
        (s) => `
        <div class="subtask-row ${s.is_completed ? "done" : ""}">
          <input type="checkbox" data-toggle-subtask="${s.id}" ${s.is_completed ? "checked" : ""} />
          <span>${escapeHtml(s.title)}</span>
          <button type="button" class="icon-btn-xs" data-del-subtask="${s.id}" title="Remove subtask">×</button>
        </div>
      `
      )
      .join("");
  } else {
    list.innerHTML = state.modalDraftSubtasks
      .map(
        (title, idx) => `
        <div class="subtask-row">
          <span>• ${escapeHtml(title)}</span>
          <button type="button" class="icon-btn-xs" data-del-draft-subtask="${idx}" title="Remove">×</button>
        </div>
      `
      )
      .join("");
  }
}

function openTaskModal({ task = null, defaultDate = null, defaultProjectId = null } = {}) {
  const backdrop = document.getElementById("taskModalBackdrop");
  const heading = document.getElementById("taskModalHeading");
  const saveBtn = document.getElementById("saveTaskBtn");
  const delBtn = document.getElementById("deleteTaskBtn");

  state.editingTaskId = task ? task.id : null;
  state.modalDraftSubtasks = [];

  if (task) {
    heading.textContent = "Edit task";
    saveBtn.textContent = "Save changes";
    delBtn.classList.remove("hidden");
    document.getElementById("taskIdInput").value = task.id;
    document.getElementById("taskTitleInput").value = task.title;
    document.getElementById("taskDescInput").value = task.description || "";
    document.getElementById("taskDueDateInput").value = task.due_date || "";
    document.getElementById("taskPriorityInput").value = String(task.priority);
    document.getElementById("taskRecurrenceInput").value = task.recurrence || "none";
    populateProjectDropdown(task.project_id);
    state.modalSelectedLabelIds = new Set(task.label_ids);
  } else {
    heading.textContent = "Add task";
    saveBtn.textContent = "Add task";
    delBtn.classList.add("hidden");
    document.getElementById("taskIdInput").value = "";
    document.getElementById("taskTitleInput").value = "";
    document.getElementById("taskDescInput").value = "";

    const fallbackDate =
      defaultDate !== null
        ? defaultDate
        : state.activeView === "today" || state.activeView === "upcoming"
          ? state.today
          : "";
    const fallbackProj =
      defaultProjectId !== null
        ? defaultProjectId
        : state.activeView === "project"
          ? state.activeProjectId
          : null;

    document.getElementById("taskDueDateInput").value = fallbackDate;
    document.getElementById("taskPriorityInput").value = "4";
    document.getElementById("taskRecurrenceInput").value = "none";
    populateProjectDropdown(fallbackProj);
    state.modalSelectedLabelIds = new Set(
      state.activeView === "label" && state.activeLabelId ? [state.activeLabelId] : []
    );
  }

  document.getElementById("newSubtaskInput").value = "";
  renderModalLabels();
  renderModalSubtasks();

  backdrop.classList.remove("hidden");
  document.getElementById("taskTitleInput").focus();
}

function closeProfileMenu() {
  const menu = document.getElementById("profileMenu");
  const btn = document.getElementById("profileBtn");
  if (menu) menu.classList.add("hidden");
  if (btn) btn.setAttribute("aria-expanded", "false");
}

function closeAllModals() {
  document.querySelectorAll(".modal-backdrop").forEach((el) => el.classList.add("hidden"));
  document.getElementById("displayPopover").classList.add("hidden");
  closeProfileMenu();
}

function exportBackupJson() {
  const payload = {
    exported_at: new Date().toISOString(),
    app: "ಸಂಕಲ್ಪ (Sankalpa) Todo",
    projects: state.projects,
    labels: state.labels,
    tasks: state.tasks,
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], {
    type: "application/json",
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `sankalpa-backup-${state.today || "export"}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
  showToast("Workspace backup exported");
}

// ---------------------------------------------------------------------------
// Actions (API Mutations)
// ---------------------------------------------------------------------------

async function toggleTaskCompletion(taskId) {
  try {
    const res = await api(`/api/tasks/${taskId}/toggle`, { method: "POST" });
    await refreshData();
    if (res.recurring_advanced) {
      showToast(
        `Recurring task moved to ${formatShortDue(res.task.due_date)}`,
        async () => {
          await api(`/api/tasks/${taskId}`, {
            method: "PATCH",
            body: { due_date: res.previous_due_date },
          });
          await refreshData();
        }
      );
    } else if (res.task.is_completed) {
      showToast("1 task completed", async () => {
        await api(`/api/tasks/${taskId}`, {
          method: "PATCH",
          body: { is_completed: false },
        });
        await refreshData();
      });
    } else {
      showToast("Task marked active");
    }
  } catch (err) {
    showToast(err.message);
  }
}

async function handleTaskFormSubmit(e) {
  e.preventDefault();
  const title = document.getElementById("taskTitleInput").value.trim();
  if (!title) return;

  const dueDateVal = document.getElementById("taskDueDateInput").value || null;
  const projectVal = document.getElementById("taskProjectInput").value;
  const payload = {
    title,
    description: document.getElementById("taskDescInput").value.trim(),
    due_date: dueDateVal,
    priority: Number(document.getElementById("taskPriorityInput").value),
    project_id: projectVal ? Number(projectVal) : null,
    recurrence: document.getElementById("taskRecurrenceInput").value,
    label_ids: Array.from(state.modalSelectedLabelIds),
  };

  try {
    if (state.editingTaskId) {
      await api(`/api/tasks/${state.editingTaskId}`, {
        method: "PATCH",
        body: {
          ...payload,
          clear_due_date: dueDateVal === null,
          clear_project: projectVal === "",
        },
      });
      showToast("Task updated");
    } else {
      await api("/api/tasks", {
        method: "POST",
        body: {
          ...payload,
          subtasks: state.modalDraftSubtasks,
        },
      });
      showToast("Task added");
    }
    closeAllModals();
    await refreshData();
  } catch (err) {
    showToast(err.message);
  }
}

async function handleAddSubtask() {
  const input = document.getElementById("newSubtaskInput");
  const title = input.value.trim();
  if (!title) return;

  if (state.editingTaskId) {
    try {
      await api(`/api/tasks/${state.editingTaskId}/subtasks`, {
        method: "POST",
        body: { title },
      });
      input.value = "";
      await refreshData();
      renderModalSubtasks();
    } catch (err) {
      showToast(err.message);
    }
  } else {
    state.modalDraftSubtasks.push(title);
    input.value = "";
    renderModalSubtasks();
  }
}

async function moveTaskToDate(taskId, targetIso) {
  const task = state.tasks.find((t) => t.id === Number(taskId));
  if (!task || task.due_date === targetIso) return;
  const prevDate = task.due_date;
  try {
    await api(`/api/tasks/${taskId}/move`, {
      method: "PATCH",
      body: { due_date: targetIso },
    });
    await refreshData();
    showToast(`Moved to ${formatShortDue(targetIso)}`, async () => {
      await api(`/api/tasks/${taskId}/move`, {
        method: "PATCH",
        body: prevDate ? { due_date: prevDate } : { clear_due_date: true },
      });
      await refreshData();
    });
  } catch (err) {
    showToast(err.message);
  }
}

async function rescheduleAllOverdue() {
  const overdue = state.tasks.filter(
    (t) => !t.is_completed && t.due_date && t.due_date < state.today
  );
  if (overdue.length === 0) return;
  try {
    await Promise.all(
      overdue.map((t) =>
        api(`/api/tasks/${t.id}/move`, {
          method: "PATCH",
          body: { due_date: state.today },
        })
      )
    );
    await refreshData();
    showToast(`Rescheduled ${overdue.length} task(s) to Today`);
  } catch (err) {
    showToast(err.message);
  }
}

// ---------------------------------------------------------------------------
// Search Palette
// ---------------------------------------------------------------------------

function openSearchModal() {
  const backdrop = document.getElementById("searchModalBackdrop");
  const input = document.getElementById("globalSearchInput");
  backdrop.classList.remove("hidden");
  input.value = "";
  renderSearchResults("");
  input.focus();
}

function renderSearchResults(query) {
  const q = query.trim().toLowerCase();
  const container = document.getElementById("searchResults");

  const matchedProjects = state.projects.filter((p) =>
    !q || p.name.toLowerCase().includes(q)
  );
  const matchedTasks = state.tasks
    .filter(
      (t) =>
        !q ||
        t.title.toLowerCase().includes(q) ||
        (t.description && t.description.toLowerCase().includes(q))
    )
    .slice(0, 12);

  const items = [];
  for (const t of matchedTasks) {
    const proj = t.project_id ? getProject(t.project_id) : null;
    items.push(`
      <button class="search-result-item" data-search-task="${t.id}" type="button">
        <span>${t.is_completed ? "✓ " : ""}${escapeHtml(t.title)}</span>
        <span class="muted">${proj ? `#${escapeHtml(proj.name)}` : "Inbox"}${t.due_date ? ` · ${escapeHtml(formatShortDue(t.due_date))}` : ""}</span>
      </button>
    `);
  }
  for (const p of matchedProjects.slice(0, 4)) {
    items.push(`
      <button class="search-result-item" data-search-project="${p.id}" type="button">
        <span><strong style="color:${escapeHtml(p.color)}">#</strong> ${escapeHtml(p.name)}</span>
        <span class="muted">Project · ${p.task_count}</span>
      </button>
    `);
  }

  container.innerHTML = items.length
    ? items.join("")
    : `<div class="empty-state"><p>No matches for "${escapeHtml(query)}"</p></div>`;
}

// ---------------------------------------------------------------------------
// Color Swatch Pickers (Project & Label Modals)
// ---------------------------------------------------------------------------

function renderSwatches(containerId, selectedColor, onSelect) {
  const el = document.getElementById(containerId);
  el.innerHTML = COLOR_PALETTE.map(
    (c) =>
      `<button type="button" class="swatch-btn ${c === selectedColor ? "selected" : ""}" style="background:${c}" data-color="${c}" aria-label="${c}"></button>`
  ).join("");
  el.onclick = (e) => {
    const btn = e.target.closest(".swatch-btn");
    if (!btn) return;
    onSelect(btn.dataset.color);
    renderSwatches(containerId, btn.dataset.color, onSelect);
  };
}

// ---------------------------------------------------------------------------
// Event Wiring
// ---------------------------------------------------------------------------

function wireEvents() {
  // Profile / Workspace dropdown menu
  const profileBtn = document.getElementById("profileBtn");
  const profileMenu = document.getElementById("profileMenu");
  profileBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    const isHidden = profileMenu.classList.toggle("hidden");
    profileBtn.setAttribute("aria-expanded", String(!isHidden));
  });
  document.getElementById("menuGoUpcoming").addEventListener("click", () => {
    closeProfileMenu();
    state.activeView = "upcoming";
    state.activeProjectId = null;
    state.activeLabelId = null;
    state.upcomingOffsetDays = 0;
    renderAll();
  });
  document.getElementById("menuGoCompleted").addEventListener("click", () => {
    closeProfileMenu();
    state.activeView = "completed";
    state.activeProjectId = null;
    state.activeLabelId = null;
    renderAll();
  });
  document.getElementById("menuExportJson").addEventListener("click", () => {
    closeProfileMenu();
    exportBackupJson();
  });
  document.getElementById("menuOpenShortcuts").addEventListener("click", () => {
    closeProfileMenu();
    document.getElementById("helpModalBackdrop").classList.remove("hidden");
  });

  // Sidebar collapse/expand
  const shell = document.getElementById("appShell");
  const expandBtn = document.getElementById("expandSidebarBtn");
  document.getElementById("collapseSidebarBtn").addEventListener("click", () => {
    shell.classList.add("sidebar-collapsed");
    expandBtn.classList.remove("hidden");
  });
  expandBtn.addEventListener("click", () => {
    shell.classList.remove("sidebar-collapsed");
    expandBtn.classList.add("hidden");
  });

  // Primary navigation
  document.querySelectorAll(".nav-item[data-view]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.activeView = btn.dataset.view;
      state.activeProjectId = null;
      state.activeLabelId = null;
      state.inlineComposerKey = null;
      renderAll();
    });
  });

  document.getElementById("sidebarAddTaskBtn").addEventListener("click", () => openTaskModal());
  document.getElementById("navSearch").addEventListener("click", openSearchModal);
  document.getElementById("notifBtn").addEventListener("click", () => {
    if (state.counts.overdue > 0) {
      state.activeView = "today";
      renderAll();
      showToast(`${state.counts.overdue} overdue task(s) shown in Today`);
    } else {
      showToast("All caught up — no overdue tasks!");
    }
  });

  // Sidebar Favorites & Projects delegation
  document.getElementById("sidebar").addEventListener("click", async (e) => {
    const favProjBtn = e.target.closest("[data-fav-project]");
    if (favProjBtn) {
      e.stopPropagation();
      const id = Number(favProjBtn.dataset.favProject);
      const proj = getProject(id);
      if (!proj) return;
      await api(`/api/projects/${id}`, {
        method: "PATCH",
        body: { is_favorite: !proj.is_favorite },
      });
      await refreshData();
      return;
    }

    const delProjBtn = e.target.closest("[data-del-project]");
    if (delProjBtn) {
      e.stopPropagation();
      const id = Number(delProjBtn.dataset.delProject);
      const proj = getProject(id);
      if (!proj || !confirm(`Delete project "${proj.name}"? Tasks will move to Inbox.`)) return;
      await api(`/api/projects/${id}`, { method: "DELETE" });
      if (state.activeView === "project" && state.activeProjectId === id) {
        state.activeView = "upcoming";
        state.activeProjectId = null;
      }
      await refreshData();
      showToast("Project deleted");
      return;
    }

    const projItem = e.target.closest("[data-open-project]");
    if (projItem) {
      state.activeView = "project";
      state.activeProjectId = Number(projItem.dataset.openProject);
      state.inlineComposerKey = null;
      renderAll();
      return;
    }

    const lblItem = e.target.closest("[data-open-label]");
    if (lblItem) {
      state.activeView = "label";
      state.activeLabelId = Number(lblItem.dataset.openLabel);
      state.inlineComposerKey = null;
      renderAll();
    }
  });

  // Topbar chip & Display popover
  document.getElementById("dismissChipBtn").addEventListener("click", () => {
    document.getElementById("sqliteChip").classList.add("hidden");
  });

  const displayPopover = document.getElementById("displayPopover");
  document.getElementById("displayBtn").addEventListener("click", (e) => {
    e.stopPropagation();
    displayPopover.classList.toggle("hidden");
  });
  document.addEventListener("click", (e) => {
    if (!e.target.closest(".display-wrapper")) {
      displayPopover.classList.add("hidden");
    }
    if (!e.target.closest(".profile-wrapper")) {
      closeProfileMenu();
    }
  });

  document.querySelectorAll(".seg-btn[data-layout]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.layout = btn.dataset.layout;
      renderAll();
    });
  });

  document.querySelectorAll("#priorityFilterRow .pill-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.priorityFilter = btn.dataset.priority;
      renderAll();
    });
  });

  document.getElementById("showCompletedToggle").addEventListener("change", (e) => {
    state.showCompleted = e.target.checked;
    renderAll();
  });

  // View Header dynamic actions
  document.getElementById("viewHeader").addEventListener("click", async (e) => {
    if (e.target.id === "openNewLabelBtn") {
      document.getElementById("labelNameInput").value = "";
      document.getElementById("labelFavoriteInput").checked = false;
      state.selectedLabelColor = "#c084fc";
      renderSwatches("labelColorSwatches", state.selectedLabelColor, (c) => {
        state.selectedLabelColor = c;
      });
      document.getElementById("labelModalBackdrop").classList.remove("hidden");
      document.getElementById("labelNameInput").focus();
    } else if (e.target.id === "toggleProjectFavHeaderBtn") {
      const proj = getProject(state.activeProjectId);
      if (!proj) return;
      await api(`/api/projects/${proj.id}`, {
        method: "PATCH",
        body: { is_favorite: !proj.is_favorite },
      });
      await refreshData();
    }
  });

  // Upcoming Date Navigation
  document.getElementById("prevWeekBtn").addEventListener("click", () => {
    state.upcomingOffsetDays -= 4;
    renderAll();
  });
  document.getElementById("nextWeekBtn").addEventListener("click", () => {
    state.upcomingOffsetDays += 4;
    renderAll();
  });
  document.getElementById("jumpTodayBtn").addEventListener("click", () => {
    state.upcomingOffsetDays = 0;
    renderAll();
  });
  const jumpDateInput = document.getElementById("jumpDateInput");
  document.getElementById("monthPickerBtn").addEventListener("click", () => {
    if (jumpDateInput.showPicker) jumpDateInput.showPicker();
    else jumpDateInput.focus();
  });
  jumpDateInput.addEventListener("change", () => {
    if (!jumpDateInput.value) return;
    state.upcomingOffsetDays = diffDays(state.today, jumpDateInput.value);
    renderAll();
  });

  // Workspace delegation (task cards, inline composer, drag-and-drop, filters)
  const ws = document.getElementById("workspace");

  ws.addEventListener("click", async (e) => {
    const toggleBtn = e.target.closest("[data-toggle-task]");
    if (toggleBtn) {
      e.stopPropagation();
      await toggleTaskCompletion(Number(toggleBtn.dataset.toggleTask));
      return;
    }

    if (e.target.id === "rescheduleOverdueBtn") {
      await rescheduleAllOverdue();
      return;
    }

    const openInline = e.target.closest("[data-open-inline]");
    if (openInline) {
      state.inlineComposerKey = openInline.dataset.openInline;
      renderWorkspace();
      return;
    }

    if (e.target.closest("[data-cancel-inline]")) {
      state.inlineComposerKey = null;
      renderWorkspace();
      return;
    }

    const openPriority = e.target.closest("[data-open-priority]");
    if (openPriority) {
      state.activeView = "priority";
      state.activePriorityView = Number(openPriority.dataset.openPriority);
      renderAll();
      return;
    }

    const favLabelBtn = e.target.closest("[data-fav-label]");
    if (favLabelBtn) {
      e.stopPropagation();
      const id = Number(favLabelBtn.dataset.favLabel);
      const lbl = getLabel(id);
      if (!lbl) return;
      await api(`/api/labels/${id}`, {
        method: "PATCH",
        body: { is_favorite: !lbl.is_favorite },
      });
      await refreshData();
      return;
    }

    const delLabelBtn = e.target.closest("[data-del-label]");
    if (delLabelBtn) {
      e.stopPropagation();
      const id = Number(delLabelBtn.dataset.delLabel);
      const lbl = getLabel(id);
      if (!lbl || !confirm(`Delete label "${lbl.name}"?`)) return;
      await api(`/api/labels/${id}`, { method: "DELETE" });
      await refreshData();
      showToast("Label deleted");
      return;
    }

    const openLabel = e.target.closest("[data-open-label]");
    if (openLabel) {
      state.activeView = "label";
      state.activeLabelId = Number(openLabel.dataset.openLabel);
      renderAll();
      return;
    }

    const card = e.target.closest(".task-card");
    if (card) {
      const id = Number(card.dataset.taskId);
      const task = state.tasks.find((t) => t.id === id);
      if (task) openTaskModal({ task });
    }
  });

  ws.addEventListener("submit", async (e) => {
    const form = e.target.closest(".inline-composer");
    if (!form) return;
    e.preventDefault();
    const title = form.querySelector("input[name='title']").value.trim();
    if (!title) return;
    const priority = Number(form.querySelector("select[name='priority']").value);
    const projVal = form.querySelector("select[name='project_id']").value;
    const dueDate = form.dataset.defaultDate || null;

    try {
      await api("/api/tasks", {
        method: "POST",
        body: {
          title,
          due_date: dueDate,
          priority,
          project_id: projVal ? Number(projVal) : null,
        },
      });
      state.inlineComposerKey = null;
      await refreshData();
      showToast("Task added");
    } catch (err) {
      showToast(err.message);
    }
  });

  // Drag-and-drop across Upcoming day columns
  ws.addEventListener("dragstart", (e) => {
    const card = e.target.closest(".task-card");
    if (!card) return;
    state.draggedTaskId = card.dataset.taskId;
    card.classList.add("dragging");
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData("text/plain", state.draggedTaskId);
  });

  ws.addEventListener("dragend", (e) => {
    const card = e.target.closest(".task-card");
    if (card) card.classList.remove("dragging");
    ws.querySelectorAll(".day-column.drag-over").forEach((c) => c.classList.remove("drag-over"));
    state.draggedTaskId = null;
  });

  ws.addEventListener("dragover", (e) => {
    const col = e.target.closest(".day-column[data-drop-date]");
    if (!col) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    col.classList.add("drag-over");
  });

  ws.addEventListener("dragleave", (e) => {
    const col = e.target.closest(".day-column[data-drop-date]");
    if (!col) return;
    if (!col.contains(e.relatedTarget)) {
      col.classList.remove("drag-over");
    }
  });

  ws.addEventListener("drop", async (e) => {
    const col = e.target.closest(".day-column[data-drop-date]");
    if (!col) return;
    e.preventDefault();
    col.classList.remove("drag-over");
    const taskId = e.dataTransfer.getData("text/plain") || state.draggedTaskId;
    if (taskId) {
      await moveTaskToDate(Number(taskId), col.dataset.dropDate);
    }
  });

  // Task Modal events
  document.getElementById("taskForm").addEventListener("submit", handleTaskFormSubmit);
  document.getElementById("closeTaskModalBtn").addEventListener("click", closeAllModals);
  document.getElementById("cancelTaskModalBtn").addEventListener("click", closeAllModals);

  document.querySelectorAll(".mini-pill[data-quick-date]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const input = document.getElementById("taskDueDateInput");
      const mode = btn.dataset.quickDate;
      if (mode === "today") input.value = state.today;
      else if (mode === "tomorrow") input.value = addDays(state.today, 1);
      else if (mode === "nextweek") input.value = addDays(state.today, 7);
      else input.value = "";
    });
  });

  document.getElementById("taskLabelPicker").addEventListener("click", (e) => {
    const chip = e.target.closest("[data-modal-label]");
    if (!chip) return;
    const id = Number(chip.dataset.modalLabel);
    if (state.modalSelectedLabelIds.has(id)) state.modalSelectedLabelIds.delete(id);
    else state.modalSelectedLabelIds.add(id);
    renderModalLabels();
  });

  document.getElementById("addSubtaskBtn").addEventListener("click", handleAddSubtask);
  document.getElementById("newSubtaskInput").addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      handleAddSubtask();
    }
  });

  document.getElementById("modalSubtaskList").addEventListener("click", async (e) => {
    const delDraft = e.target.closest("[data-del-draft-subtask]");
    if (delDraft) {
      state.modalDraftSubtasks.splice(Number(delDraft.dataset.delDraftSubtask), 1);
      renderModalSubtasks();
      return;
    }

    const delSub = e.target.closest("[data-del-subtask]");
    if (delSub && state.editingTaskId) {
      await api(`/api/tasks/${state.editingTaskId}/subtasks/${delSub.dataset.delSubtask}`, {
        method: "DELETE",
      });
      await refreshData();
      renderModalSubtasks();
    }
  });

  document.getElementById("modalSubtaskList").addEventListener("change", async (e) => {
    const cb = e.target.closest("[data-toggle-subtask]");
    if (!cb || !state.editingTaskId) return;
    await api(`/api/tasks/${state.editingTaskId}/subtasks/${cb.dataset.toggleSubtask}`, {
      method: "PATCH",
      body: { is_completed: cb.checked },
    });
    await refreshData();
    renderModalSubtasks();
  });

  document.getElementById("deleteTaskBtn").addEventListener("click", async () => {
    if (!state.editingTaskId) return;
    await api(`/api/tasks/${state.editingTaskId}`, { method: "DELETE" });
    closeAllModals();
    await refreshData();
    showToast("Task deleted");
  });

  // Project Modal
  document.getElementById("addProjectBtn").addEventListener("click", () => {
    document.getElementById("projectNameInput").value = "";
    document.getElementById("projectFavoriteInput").checked = false;
    document.getElementById("projectSharedInput").checked = false;
    state.selectedProjectColor = COLOR_PALETTE[0];
    renderSwatches("projectColorSwatches", state.selectedProjectColor, (c) => {
      state.selectedProjectColor = c;
    });
    document.getElementById("projectModalBackdrop").classList.remove("hidden");
    document.getElementById("projectNameInput").focus();
  });
  document.getElementById("closeProjectModalBtn").addEventListener("click", closeAllModals);
  document.getElementById("cancelProjectModalBtn").addEventListener("click", closeAllModals);

  document.getElementById("projectForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const name = document.getElementById("projectNameInput").value.trim();
    if (!name) return;
    try {
      const created = await api("/api/projects", {
        method: "POST",
        body: {
          name,
          color: state.selectedProjectColor,
          is_favorite: document.getElementById("projectFavoriteInput").checked,
          is_shared: document.getElementById("projectSharedInput").checked,
        },
      });
      closeAllModals();
      state.activeView = "project";
      state.activeProjectId = created.id;
      await refreshData();
      showToast(`Project #${created.name} created`);
    } catch (err) {
      showToast(err.message);
    }
  });

  // Label Modal
  document.getElementById("closeLabelModalBtn").addEventListener("click", closeAllModals);
  document.getElementById("cancelLabelModalBtn").addEventListener("click", closeAllModals);
  document.getElementById("labelForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const name = document.getElementById("labelNameInput").value.trim();
    if (!name) return;
    try {
      const created = await api("/api/labels", {
        method: "POST",
        body: {
          name,
          color: state.selectedLabelColor,
          is_favorite: document.getElementById("labelFavoriteInput").checked,
        },
      });
      closeAllModals();
      await refreshData();
      showToast(`Label @${created.name} created`);
    } catch (err) {
      showToast(err.message);
    }
  });

  // Search Modal
  document.getElementById("closeSearchModalBtn").addEventListener("click", closeAllModals);
  document.getElementById("globalSearchInput").addEventListener("input", (e) => {
    renderSearchResults(e.target.value);
  });
  document.getElementById("searchResults").addEventListener("click", (e) => {
    const taskBtn = e.target.closest("[data-search-task]");
    if (taskBtn) {
      const task = state.tasks.find((t) => t.id === Number(taskBtn.dataset.searchTask));
      closeAllModals();
      if (task) openTaskModal({ task });
      return;
    }
    const projBtn = e.target.closest("[data-search-project]");
    if (projBtn) {
      closeAllModals();
      state.activeView = "project";
      state.activeProjectId = Number(projBtn.dataset.searchProject);
      renderAll();
    }
  });

  // Help Modal
  document.getElementById("helpBtn").addEventListener("click", () => {
    document.getElementById("helpModalBackdrop").classList.remove("hidden");
  });
  document.getElementById("closeHelpModalBtn").addEventListener("click", closeAllModals);

  // Backdrop click to close modals
  document.querySelectorAll(".modal-backdrop").forEach((backdrop) => {
    backdrop.addEventListener("click", (e) => {
      if (e.target === backdrop) closeAllModals();
    });
  });

  // Toast Undo
  document.getElementById("toastUndoBtn").addEventListener("click", async () => {
    if (!state.undoAction) return;
    const fn = state.undoAction;
    state.undoAction = null;
    document.getElementById("toast").classList.add("hidden");
    await fn();
  });

  // Global keyboard shortcuts
  document.addEventListener("keydown", (e) => {
    const tag = document.activeElement?.tagName;
    const inField = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";

    if (e.key === "Escape") {
      closeAllModals();
      if (state.inlineComposerKey) {
        state.inlineComposerKey = null;
        renderWorkspace();
      }
      return;
    }

    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
      e.preventDefault();
      openSearchModal();
      return;
    }

    if (inField) return;

    if (e.key.toLowerCase() === "q") {
      e.preventDefault();
      openTaskModal();
    } else if (e.key === "/") {
      e.preventDefault();
      openSearchModal();
    } else if (e.key.toLowerCase() === "b" && state.activeView === "upcoming") {
      state.layout = state.layout === "board" ? "list" : "board";
      renderAll();
    } else if (e.key.toLowerCase() === "t" && state.activeView === "upcoming") {
      state.upcomingOffsetDays = 0;
      renderAll();
    }
  });
}

// ---------------------------------------------------------------------------
// Init
// ---------------------------------------------------------------------------

document.addEventListener("DOMContentLoaded", async () => {
  wireEvents();
  try {
    await refreshData();
  } catch (err) {
    showToast(`Failed to load workspace: ${err.message}`);
  }
});
