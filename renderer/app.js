const VIEW_TITLES = {
  day: "День",
  week: "Неделя",
  month: "Месяц",
  timeline: "Таймлайн"
};

const HABIT_SELECTS = ["phoneBoundary", "gym", "walk", "alcohol", "nicotine"];
const HABIT_LABELS = {
  phoneBoundary: "Телефон в 23:00",
  gym: "Тренировка",
  walk: "Прогулка",
  alcohol: "Алкоголь",
  nicotine: "Никотин",
  workoutMinutes: "Минут тренировки",
  waterMl: "Вода, мл",
  nutritionNote: "Питание",
  sexCount: "Интимность"
};
const OURA_FIELDS = [
  ["ouraReadinessScore", "readinessScore"],
  ["ouraSleepScore", "sleepScore"],
  ["ouraActivityScore", "activityScore"],
  ["ouraRespiratoryRate", "respiratoryRate"],
  ["ouraActiveCalories", "activeCalories"],
  ["ouraTotalSleep", "totalSleep"],
  ["ouraBedtime", "bedtime"],
  ["ouraWakeTime", "wakeTime"],
  ["ouraNote", "note"]
];

const state = {
  meta: null,
  day: null,
  week: null,
  monthDays: [],
  periods: {
    week: null,
    month: null
  },
  gamification: {
    week: null
  },
  progress: {
    week: null,
    month: null,
    weekHistory: null,
    monthHistory: null
  },
  view: "day",
  timelineScope: "week",
  date: "",
  draggedTaskId: "",
  draggedPeriodItem: {
    kind: "",
    id: ""
  },
  daySaveTimer: null,
  daySaveChain: Promise.resolve(),
  pendingDaySave: null,
  loadVersion: 0,
  editingTaskId: "",
  editingPeriodItem: {
    kind: "",
    id: ""
  }
};

const els = {
  repoRoot: document.querySelector("#repo-root"),
  dateInput: document.querySelector("#date-input"),
  previousPeriodButton: document.querySelector("#previous-period-button"),
  nextPeriodButton: document.querySelector("#next-period-button"),
  todayButton: document.querySelector("#today-button"),
  periodLabel: document.querySelector("#period-label"),
  viewTitle: document.querySelector("#view-title"),
  dayUpdated: document.querySelector("#day-updated"),
  dayCompletion: document.querySelector("#day-completion"),
  taskForm: document.querySelector("#task-form"),
  taskTitle: document.querySelector("#task-title"),
  taskDirection: document.querySelector("#task-direction"),
  taskImportant: document.querySelector("#task-important"),
  taskList: document.querySelector("#task-list"),
  habitList: document.querySelector("#habit-list"),
  energy: document.querySelector("#energy"),
  productivity: document.querySelector("#productivity"),
  sexCount: document.querySelector("#sex-count"),
  workoutMinutes: document.querySelector("#workout-minutes"),
  saveDayButton: document.querySelector("#save-day-button"),
  ouraReadinessScore: document.querySelector("#oura-readiness-score"),
  ouraSleepScore: document.querySelector("#oura-sleep-score"),
  ouraActivityScore: document.querySelector("#oura-activity-score"),
  ouraRespiratoryRate: document.querySelector("#oura-respiratory-rate"),
  ouraActiveCalories: document.querySelector("#oura-active-calories"),
  ouraTotalSleep: document.querySelector("#oura-total-sleep"),
  ouraBedtime: document.querySelector("#oura-bedtime"),
  ouraWakeTime: document.querySelector("#oura-wake-time"),
  ouraNote: document.querySelector("#oura-note"),
  weekView: document.querySelector("#view-week"),
  monthView: document.querySelector("#view-month"),
  timelineView: document.querySelector("#view-timeline")
};

async function api(apiPath, options = {}) {
  if (shouldInvalidateLoadedDate(apiPath, options)) {
    invalidateLoadedDate();
  }

  const response = await fetch(apiPath, {
    headers: {
      "Content-Type": "application/json",
      ...(options.headers || {})
    },
    ...options
  });

  const payload = await response.json().catch(() => ({}));

  if (!response.ok) {
    const message = [payload.error, payload.stderr, payload.stdout].filter(Boolean).join("\n");
    throw new Error(message || `Request failed: ${response.status}`);
  }

  return payload;
}

function requestMethod(options = {}) {
  return (options.method || "GET").toUpperCase();
}

function shouldInvalidateLoadedDate(apiPath, options = {}) {
  return requestMethod(options) !== "GET";
}

function invalidateLoadedDate() {
  state.loadVersion += 1;
}

async function init() {
  bindEvents();
  state.meta = await api("/api/meta");
  state.meta.habits = mergeHabitMeta(state.meta.habits);
  state.date = state.meta.today;
  els.dateInput.value = state.date;
  renderMeta();
  renderDirectionOptions();
  await loadDate(state.date);
}

function bindEvents() {
  document.querySelectorAll("[data-view]").forEach((button) => {
    button.addEventListener("click", () => switchView(button.dataset.view));
  });

  els.dateInput.addEventListener("change", async () => {
    await jumpToDate(els.dateInput.value);
  });

  els.previousPeriodButton.addEventListener("click", async () => {
    await jumpToDate(shiftSelectedDate(-1));
  });

  els.nextPeriodButton.addEventListener("click", async () => {
    await jumpToDate(shiftSelectedDate(1));
  });

  els.todayButton.addEventListener("click", async () => {
    await jumpToDate(state.meta.today);
  });

  els.taskForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const title = els.taskTitle.value.trim();
    if (!title) return;

    state.day = await api(`/api/day/${state.date}/tasks`, {
      method: "POST",
      body: JSON.stringify({
        title,
        direction: els.taskDirection.value,
        important: els.taskImportant.checked
      })
    });

    els.taskTitle.value = "";
    els.taskImportant.checked = false;
    await refreshAfterDayChange();
  });

  els.taskList.addEventListener("change", async (event) => {
    const target = event.target;
    const taskId = target.closest("[data-task-node]")?.dataset.taskId;
    if (!taskId || !target.matches("[data-task-direction]")) return;

    state.day = await api(`/api/day/${state.date}/tasks/${taskId}`, {
      method: "PATCH",
      body: JSON.stringify({ direction: target.value })
    });
    await refreshAfterDayChange();
  });

  els.taskList.addEventListener("click", async (event) => {
    const target = event.target;
    const taskNode = target.closest("[data-task-node]");
    const taskId = taskNode?.dataset.taskId;

    if (target.matches("[data-task-title]") && taskId) {
      state.editingTaskId = taskId;
      renderTasks();
      requestAnimationFrame(() => {
        const input = els.taskList.querySelector(`[data-task-title-input][data-task-id="${cssEscape(taskId)}"]`);
        input?.focus();
        input?.select();
      });
      return;
    }

    if (target.matches("[data-task-important]") && taskId) {
      const task = findTask(taskId);
      state.day = await api(`/api/day/${state.date}/tasks/${taskId}`, {
        method: "PATCH",
        body: JSON.stringify({ important: !task.important })
      });
      await refreshAfterDayChange();
      return;
    }

    if (target.matches("[data-task-complete]") && taskId) {
      const task = findTask(taskId);
      const nextStatus = task.status === "done" ? "planned" : "done";
      state.day = await api(`/api/day/${state.date}/tasks/${taskId}`, {
        method: "PATCH",
        body: JSON.stringify({ status: nextStatus })
      });
      await refreshAfterDayChange();
    }

    if (target.matches("[data-add-step]") && taskNode) {
      const form = taskNode.querySelector(":scope > [data-step-form]");
      form.hidden = false;
      form.querySelector("[data-step-input]").focus();
    }

    if (target.matches("[data-cancel-step]") && taskNode) {
      const form = taskNode.querySelector(":scope > [data-step-form]");
      form.reset();
      form.hidden = true;
    }

    if (target.matches("[data-delete-task]") && taskId) {
      state.day = await api(`/api/day/${state.date}/tasks/${taskId}`, {
        method: "DELETE"
      });
      await refreshAfterDayChange();
    }
  });

  els.taskList.addEventListener("submit", async (event) => {
    if (event.target.matches("[data-title-edit-form]")) {
      event.preventDefault();
      await saveEditedTaskTitle(event.target);
      return;
    }

    if (!event.target.matches("[data-step-form]")) return;
    event.preventDefault();

    const taskNode = event.target.closest("[data-task-node]");
    const input = event.target.querySelector("[data-step-input]");
    const title = input.value.trim();
    if (!title) return;

    state.day = await api(`/api/day/${state.date}/tasks`, {
      method: "POST",
      body: JSON.stringify({
        title,
        parentId: taskNode.dataset.taskId
      })
    });
    await refreshAfterDayChange();
  });

  els.taskList.addEventListener("keydown", (event) => {
    if (!event.target.matches("[data-task-title-input]") || event.key !== "Escape") return;
    event.preventDefault();
    state.editingTaskId = "";
    renderTasks();
  });

  els.taskList.addEventListener("focusout", async (event) => {
    if (!event.target.matches("[data-task-title-input]")) return;
    const form = event.target.closest("[data-title-edit-form]");
    window.setTimeout(async () => {
      if (!form.isConnected || form.dataset.saving === "true") return;
      await saveEditedTaskTitle(form);
    }, 0);
  });

  els.taskList.addEventListener("dragstart", (event) => {
    const taskNode = event.target.closest("[data-task-node]");
    if (!taskNode) return;
    state.draggedTaskId = taskNode.dataset.taskId;
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", state.draggedTaskId);
    taskNode.classList.add("dragging");
  });

  els.taskList.addEventListener("dragend", () => {
    document.querySelectorAll(".dragging").forEach((node) => node.classList.remove("dragging"));
    state.draggedTaskId = "";
  });

  els.taskList.addEventListener("dragover", (event) => {
    if (state.draggedTaskId && event.target.closest("[data-task-row]")) {
      event.preventDefault();
      event.dataTransfer.dropEffect = "move";
    }
  });

  els.taskList.addEventListener("drop", async (event) => {
    const draggedNode = getDraggedTaskNode();
    if (!draggedNode) return;
    event.preventDefault();

    const targetRow = event.target.closest("[data-task-row]");

    if (targetRow) {
      const targetNode = targetRow.closest("[data-task-node]");
      if (targetNode && targetNode !== draggedNode) {
        if (moveNodeNearTarget(draggedNode, targetNode, event)) {
          await saveTaskOrder();
        }
      }
    }
  });

  els.saveDayButton.addEventListener("click", saveDayFields);
  els.habitList.addEventListener("change", scheduleSaveDayFields);
  els.habitList.addEventListener("input", scheduleSaveDayFields);

  for (const element of [
    els.energy,
    els.productivity,
    ...OURA_FIELDS.map(([elementName]) => els[elementName])
  ]) {
    element.addEventListener("change", scheduleSaveDayFields);
    element.addEventListener("input", scheduleSaveDayFields);
  }

  for (const view of [els.weekView, els.monthView]) {
    view.addEventListener("submit", handlePeriodSubmit);
    view.addEventListener("click", handlePeriodClick);
    view.addEventListener("change", handlePeriodChange);
    view.addEventListener("keydown", handlePeriodKeydown);
    view.addEventListener("focusout", handlePeriodFocusOut);
    view.addEventListener("dragstart", handlePeriodDragStart);
    view.addEventListener("dragend", handlePeriodDragEnd);
    view.addEventListener("dragover", handlePeriodDragOver);
    view.addEventListener("drop", handlePeriodDrop);
  }

  els.timelineView.addEventListener("click", handleTimelineClick);

}

async function loadDate(date) {
  const loadVersion = ++state.loadVersion;
  const [day, week, weekPeriod, monthPeriod, weekGamification, progress, monthDays] = await Promise.all([
    api(`/api/day/${date}`),
    api(`/api/week/${date}`),
    api(`/api/period/week/${date}`),
    api(`/api/period/month/${date}`),
    api(`/api/gamification/week/${date}`),
    loadProgressObjects(date),
    loadMonthDays(date)
  ]);
  if (loadVersion !== state.loadVersion || date !== state.date) return;

  state.day = day;
  state.week = week;
  state.periods.week = weekPeriod;
  state.periods.month = monthPeriod;
  state.gamification.week = weekGamification;
  state.progress = progress;
  state.monthDays = monthDays;
  renderAll();
}

function parseDateParts(value) {
  const [year, month, day] = value.split("-").map(Number);
  return new Date(year, month - 1, day);
}

function formatIsoDate(date) {
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0")
  ].join("-");
}

function shiftSelectedDate(amount) {
  const date = parseDateParts(state.date);
  if (state.view === "day") {
    date.setDate(date.getDate() + amount);
  } else if (state.view === "week" || state.view === "timeline") {
    date.setDate(date.getDate() + amount * 7);
  } else if (state.view === "month") {
    const originalDay = date.getDate();
    date.setDate(1);
    date.setMonth(date.getMonth() + amount);
    const lastDay = new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate();
    date.setDate(Math.min(originalDay, lastDay));
  }
  return formatIsoDate(date);
}

async function jumpToDate(date) {
  await flushPendingDaySave();
  state.date = date;
  els.dateInput.value = state.date;
  await loadDate(state.date);
}

async function loadMonthDays(date) {
  const dates = datesInMonth(date);
  return Promise.all(dates.map((dayDate) => api(`/api/day/${dayDate}`)));
}

async function loadProgressObjects(date) {
  const [week, month, weekHistory, monthHistory] = await Promise.all([
    api(`/api/progress/week/${date}`),
    api(`/api/progress/month/${date}`),
    api(`/api/progress/week/${date}/history?limit=8`),
    api(`/api/progress/month/${date}/history?limit=6`)
  ]);
  return { week, month, weekHistory, monthHistory };
}

async function refreshAfterDayChange() {
  const date = state.date;
  const loadVersion = ++state.loadVersion;
  const [day, week, weekPeriod, monthPeriod, weekGamification, progress, monthDays] = await Promise.all([
    api(`/api/day/${date}`),
    api(`/api/week/${date}`),
    api(`/api/period/week/${date}`),
    api(`/api/period/month/${date}`),
    api(`/api/gamification/week/${date}`),
    loadProgressObjects(date),
    loadMonthDays(date)
  ]);
  if (loadVersion !== state.loadVersion || date !== state.date) return;

  state.day = day;
  state.week = week;
  state.periods.week = weekPeriod;
  state.periods.month = monthPeriod;
  state.gamification.week = weekGamification;
  state.progress = progress;
  state.monthDays = monthDays;
  renderAll();
}

function scheduleSaveDayFields() {
  state.pendingDaySave = {
    date: state.date,
    patch: collectDayFieldsPatch(),
    rerender: false
  };
  window.clearTimeout(state.daySaveTimer);
  state.daySaveTimer = window.setTimeout(() => {
    flushPendingDaySave().catch(showFatalError);
  }, 450);
}

async function saveDayFields(options = {}) {
  const { rerender = true } = options;
  window.clearTimeout(state.daySaveTimer);
  state.pendingDaySave = {
    date: state.date,
    patch: collectDayFieldsPatch(),
    rerender
  };
  await flushPendingDaySave({ rerender });
}

async function flushPendingDaySave(options = {}) {
  window.clearTimeout(state.daySaveTimer);
  const pending = state.pendingDaySave;
  if (!pending) {
    await state.daySaveChain;
    return state.day;
  }

  state.pendingDaySave = null;
  const rerender = options.rerender ?? pending.rerender ?? true;
  return enqueueDayFieldSave(pending.date, pending.patch, { rerender });
}

function enqueueDayFieldSave(date, patch, options = {}) {
  const { rerender = false } = options;
  const save = state.daySaveChain
    .catch(() => {})
    .then(async () => {
      const savedDay = await api(`/api/day/${date}`, {
        method: "PATCH",
        body: JSON.stringify(patch)
      });

      if (state.date === date) {
        state.day = savedDay;
        if (rerender) {
          await refreshAfterDayChange();
        } else {
          els.dayUpdated.textContent = savedDay.updatedAt
            ? `РѕР±РЅРѕРІР»РµРЅРѕ ${formatDateTime(savedDay.updatedAt)}`
            : "РµС‰Рµ РЅРµ СЃРѕС…СЂР°РЅСЏР»РѕСЃСЊ";
        }
      }

      return savedDay;
    });

  state.daySaveChain = save;
  return save;
}

function switchView(view) {
  state.view = view;
  for (const button of document.querySelectorAll("[data-view]")) {
    button.classList.toggle("active", button.dataset.view === view);
  }
  for (const panel of document.querySelectorAll("[data-view-panel]")) {
    panel.hidden = panel.dataset.viewPanel !== view;
  }
  renderCurrentView();
  renderPeriodLabel();
  renderEditingContext();
}

function renderAll() {
  renderDay();
  renderPeriodView("week");
  renderPeriodView("month");
  renderTimeline();
  renderPeriodLabel();
  renderEditingContext();
  renderCurrentView();
}

function renderCurrentView() {
  els.viewTitle.textContent = VIEW_TITLES[state.view] || "День";
  if (state.view === "week") renderPeriodView("week");
  if (state.view === "month") renderPeriodView("month");
  if (state.view === "timeline") renderTimeline();
}

function renderPeriodLabel() {
  if (!els.periodLabel) return;
  if (state.view === "day") {
    els.periodLabel.textContent = `День: ${state.date}`;
    return;
  }
  if (state.view === "week") {
    const dates = state.week?.dates || [];
    const first = dates[0] || state.date;
    const last = dates[dates.length - 1] || state.date;
    els.periodLabel.textContent = `Неделя: ${state.week?.id || ""} · ${first} - ${last}`;
    return;
  }
  if (state.view === "month") {
    els.periodLabel.textContent = `Месяц: ${state.date.slice(0, 7)}`;
    return;
  }
  els.periodLabel.textContent = `Таймлайн: ${state.week?.id || state.date}`;
}

function renderEditingContext() {
  const isToday = state.date === state.meta.today;
  document.body.classList.toggle("is-editing-past", !isToday);
  if (!els.periodLabel || isToday) return;
  els.periodLabel.textContent = `${els.periodLabel.textContent} · редактируется прошлый период`;
}

function renderMeta() {
  els.repoRoot.textContent = state.meta.repoRoot;
}

function renderDirectionOptions() {
  const options = directionOptionsHtml();
  els.taskDirection.innerHTML = options;
}

function mergeHabitMeta(habits = []) {
  const byId = new Map(habits.map((habit) => [habit.id, habit]));
  const requiredIds = [...HABIT_SELECTS, "workoutMinutes", "waterMl", "nutritionNote", "sexCount"];

  for (const id of requiredIds) {
    if (!byId.has(id)) {
      byId.set(id, { id, label: HABIT_LABELS[id] || id });
    }
  }

  return [...byId.values()];
}

function renderDay() {
  els.dayUpdated.textContent = state.day.updatedAt
    ? `обновлено ${formatDateTime(state.day.updatedAt)}`
    : "еще не сохранялось";

  const summary = summarizeDays([state.day]);
  els.dayCompletion.textContent = `${summary.totals.completionRate}%`;

  renderTasks();
  renderHabits();
  renderMetricFields();
}

function renderTasks() {
  if (!state.day.tasks.length) {
    els.taskList.innerHTML = '<div class="empty-state">План пока пуст.</div>';
    return;
  }

  const { roots, byParent } = buildTaskTree(state.day.tasks);
  els.taskList.innerHTML = `
    ${roots.map((task) => renderTaskNode(task, byParent)).join("")}
  `;
}

function renderTaskNode(task, byParent) {
  const children = byParent.get(task.id) || [];
  const isDone = task.status === "done";
  const direction = directionById(task.direction);
  const isChild = Boolean(task.parentId);
  const isEditing = state.editingTaskId === task.id;

  return `
    <div class="task-node" data-task-node data-task-id="${task.id}">
      <div class="task-row ${isDone ? "done" : ""} ${isChild ? "nested" : ""} ${task.important ? "important" : ""}"
        data-task-row draggable="true">
        <button class="drag-handle" type="button"
          aria-label="Перетащить: ${escapeHtml(task.title)}">⋮⋮</button>
        <button class="complete-button" type="button" data-task-complete
          aria-label="${isDone ? "Вернуть в план" : "Отметить выполненной"}: ${escapeHtml(task.title)}">
          ${isDone ? "✓" : ""}
        </button>
        <div class="task-main">
          <div class="task-title">
            <button class="importance-button ${task.important ? "active" : ""}" type="button"
              data-task-important
              aria-label="${task.important ? "Снять важность" : "Отметить важной"}: ${escapeHtml(task.title)}">!</button>
            ${
              isEditing
                ? `<form class="task-title-edit" data-title-edit-form>
                    <input data-task-title-input data-task-id="${task.id}" type="text"
                      value="${escapeHtml(task.title)}" autocomplete="off" />
                  </form>`
                : `<span data-task-title tabindex="0">${escapeHtml(task.title)}</span>`
            }
          </div>
          <div class="muted small">${escapeHtml(direction.label)}</div>
        </div>
        ${
          isChild
            ? ""
            : `<select data-task-direction aria-label="Направление задачи">${directionOptionsHtml(task.direction)}</select>`
        }
        <div class="task-actions">
          <button class="secondary compact-button" type="button" data-add-step
            aria-label="Добавить шаг: ${escapeHtml(task.title)}">+ шаг</button>
          <button class="secondary delete-button compact-button" type="button" data-delete-task
            aria-label="Удалить: ${escapeHtml(task.title)}">×</button>
        </div>
      </div>
      <form class="step-form" data-step-form hidden>
        <input data-step-input type="text" placeholder="Новый шаг" autocomplete="off" />
        <button type="submit">Добавить</button>
        <button class="secondary" type="button" data-cancel-step>Отмена</button>
      </form>
      <div class="task-children" data-parent-container="${task.id}">
        ${children.map((child) => renderTaskNode(child, byParent)).join("")}
      </div>
    </div>
  `;
}

function buildTaskTree(tasks) {
  const byParent = new Map();
  for (const task of tasks) {
    const parentId = task.parentId || "";
    if (!byParent.has(parentId)) byParent.set(parentId, []);
    byParent.get(parentId).push(task);
  }
  return { roots: byParent.get("") || [], byParent };
}

function renderHabits() {
  const selectRows = HABIT_SELECTS.map((habitId) => {
    const habit = state.meta.habits.find((item) => item.id === habitId);
    const value = state.day.habits[habitId] || "unknown";
    return `
      <div class="habit-row">
        <strong>${escapeHtml(habit.label)}</strong>
        <select id="habit-${habitId}" data-habit="${habitId}">
          <option value="unknown" ${value === "unknown" ? "selected" : ""}>Не указано</option>
          <option value="yes" ${value === "yes" ? "selected" : ""}>Да</option>
          <option value="no" ${value === "no" ? "selected" : ""}>Нет</option>
        </select>
      </div>
    `;
  }).join("");

  els.habitList.innerHTML = `
    ${selectRows}
    <div class="habit-row">
      <strong>Минут тренировки</strong>
      <input id="workout-minutes" data-habit="workoutMinutes" type="number" min="0" step="1" inputmode="numeric" />
    </div>
    <div class="habit-row">
      <strong>Вода, мл</strong>
      <input id="water-ml" data-habit="waterMl" type="number" min="0" step="50" inputmode="numeric" />
    </div>
    <div class="habit-row wide-habit-row">
      <strong>Питание</strong>
      <input id="nutrition-note" data-habit="nutritionNote" type="text" placeholder="Коротко: что важно по еде" />
    </div>
    <div class="habit-row">
      <strong>Интимность</strong>
      <input id="sex-count" data-habit="sexCount" type="number" min="0" step="1" inputmode="numeric" />
    </div>
  `;

  els.workoutMinutes = document.querySelector("#workout-minutes");
  els.waterMl = document.querySelector("#water-ml");
  els.nutritionNote = document.querySelector("#nutrition-note");
  els.sexCount = document.querySelector("#sex-count");
  els.workoutMinutes.value = state.day.habits.workoutMinutes || "";
  els.waterMl.value = state.day.habits.waterMl || "";
  els.nutritionNote.value = state.day.habits.nutritionNote || "";
  els.sexCount.value = state.day.habits.sexCount || "";
}

function renderMetricFields() {
  els.energy.value = state.day.metrics.energy || "";
  els.productivity.value = state.day.metrics.productivity || "";

  const oura = state.day.metrics.oura || {};
  for (const [elementName, fieldName] of OURA_FIELDS) {
    els[elementName].value = oura[fieldName] || "";
  }
}

function renderPeriodView(kind) {
  const period = state.periods[kind];
  if (!period) return;

  const container = kind === "week" ? els.weekView : els.monthView;
  const days = kind === "week" ? state.week.days : state.monthDays;
  const summary = summarizeDays(days);

  container.innerHTML = `
    ${kind === "week" ? renderWeekGamification(state.gamification.week) : ""}
    ${kind === "month" ? renderMonthProgressPanel(state.progress.monthHistory) : ""}
    <div class="period-layout">
      <div class="panel">
        <div class="panel-header">
          <div>
            <h2>${kind === "week" ? "План недели" : "План месяца"}</h2>
            <div class="muted small">${escapeHtml(period.id)}</div>
          </div>
          <div class="completion-pill">${summary.totals.completionRate}%</div>
        </div>
        <form class="period-form" data-period-form="${kind}">
          <input data-period-title type="text" placeholder="Новый фокус" autocomplete="off" />
          <select data-period-direction>${directionOptionsHtml()}</select>
          <button type="submit">Добавить</button>
        </form>
        <div class="period-items" data-period-items="${kind}">
          ${renderPeriodItems(kind, period.items)}
        </div>
      </div>

      <div class="panel">
        <div class="panel-header">
          <h2>Выполнение</h2>
          <div class="muted small">${summary.totals.done}/${summary.totals.total}</div>
        </div>
        <div class="period-stat">Тренировки: ${summary.totals.workoutMinutes} мин</div>
        <div class="progress-bar">
          <div class="progress-fill" style="width: ${summary.totals.completionRate}%"></div>
        </div>
        <div class="direction-summary">
          ${renderDirectionSummary(summary)}
        </div>
      </div>
    </div>
  `;
}

function renderWeekGamification(review) {
  if (!review) return "";
  const activeProfile = state.progress.weekHistory?.items?.[0] || state.progress.week || review;
  const comparison = activeProfile?.comparison || null;
  const closedLabel = review.status === "closed"
    ? `Итог недели закрыт${review.closedAt ? ` ${formatDateTime(review.closedAt)}` : ""}`
    : "Итог недели открыт";

  return `
    <section class="panel gamification-panel" aria-label="Прокачка недели">
      <div class="panel-header">
        <div>
          <h2>Прокачка недели</h2>
          <div class="muted small">${escapeHtml(review.id)} · ${closedLabel}</div>
        </div>
        <div class="week-strength">
          <span>Сила недели</span>
          <strong id="week-xp-total">${Number(review.xp?.total || 0)} XP</strong>
        </div>
      </div>

      <div class="gamification-grid gamification-grid-radar">
        ${renderProgressRadar(activeProfile, comparison)}

        <div class="sphere-list" aria-label="Сферы">
          ${renderGamificationSpheres(review.spheres || [])}
        </div>

        <div class="review-stack">
          <div class="level-box">
            <div class="level-row">
              <strong>Уровень ${Number(review.level?.level || 1)}</strong>
              <span>${Number(review.level?.progress || 0)}%</span>
            </div>
            <div class="progress-bar">
              <div class="progress-fill" style="width: ${Number(review.level?.progress || 0)}%"></div>
            </div>
            <div class="xp-breakdown">
              <span>База ${Number(review.xp?.baseline || 0)}</span>
              <span>Вклад ${Number(review.xp?.impact || 0)}</span>
              <span>Ритм ${Number(review.xp?.discipline || 0)}</span>
            </div>
          </div>

          <div>
            <h3>Слабые сферы</h3>
            <div class="weak-spheres">
              ${renderWeakSpheres(review.weakSpheres || [])}
            </div>
          </div>

          <div>
            <h3>Прорывы</h3>
            <div class="achievement-list">
              ${renderAchievements(review.achievements || [])}
            </div>
          </div>
        </div>
      </div>
      ${renderProgressHistoryStrip(state.progress.weekHistory)}

      <div class="review-controls">
        <div>
          <h3>Итог недели</h3>
          <div class="muted small">Черновая оценка помогает сориентироваться, итоговую можно поправить вручную.</div>
        </div>
        <div class="score-grid">
          ${(review.spheres || []).map(renderScoreInput).join("")}
        </div>
        <label class="review-note-field">
          Заметка к итогу
          <textarea data-week-review-notes rows="2" placeholder="Что важно помнить про эту неделю">${escapeHtml(review.notes || "")}</textarea>
        </label>
        <form class="achievement-form" data-achievement-form>
          <input data-achievement-title type="text" placeholder="Новый прорыв" autocomplete="off" />
          <select data-achievement-direction>${gamificationDirectionOptions(review.spheres || [])}</select>
          <select data-achievement-kind>${achievementKindOptions()}</select>
          <input data-achievement-xp type="number" min="0" step="10" value="80" aria-label="XP" />
          <button type="submit" data-add-achievement>Добавить</button>
        </form>
        <div class="review-actions">
          <button class="secondary" type="button" data-save-review>Сохранить итог</button>
          <button type="button" data-close-review>Закрыть неделю</button>
        </div>
      </div>
    </section>
  `;
}

function renderMonthProgressPanel(history) {
  const profile = history?.items?.[0] || state.progress.month;
  if (!profile) return "";

  return `
    <section class="panel gamification-panel" aria-label="Профиль месяца">
      <div class="panel-header">
        <div>
          <h2>Профиль месяца</h2>
          <div class="muted small">${escapeHtml(profile.id)}</div>
        </div>
        <div class="week-strength">
          <span>Сила месяца</span>
          <strong>${Number(profile.xp?.total || 0)} XP</strong>
        </div>
      </div>
      <div class="gamification-grid progress-profile-grid">
        ${renderProgressRadar(profile, profile.comparison || null)}
        <div class="sphere-list" aria-label="Сферы месяца">
          ${renderGamificationSpheres(profile.spheres || [])}
        </div>
      </div>
      ${renderProgressHistoryStrip(history)}
    </section>
  `;
}

function radarPoint(index, total, value, radius = 92, center = 110) {
  const angle = -Math.PI / 2 + (Math.PI * 2 * index) / total;
  const normalized = Math.max(0, Math.min(10, Number(value) || 0)) / 10;
  return {
    x: center + Math.cos(angle) * radius * normalized,
    y: center + Math.sin(angle) * radius * normalized
  };
}

function radarPolygonPoints(spheres) {
  return spheres
    .map((sphere, index) => radarPoint(index, spheres.length, sphere.score))
    .map((point) => `${point.x.toFixed(1)},${point.y.toFixed(1)}`)
    .join(" ");
}

function radarAxisEnd(index, total, radius = 96, center = 110) {
  const angle = -Math.PI / 2 + (Math.PI * 2 * index) / total;
  return {
    x: center + Math.cos(angle) * radius,
    y: center + Math.sin(angle) * radius
  };
}

function radarLabelPoint(index, total, radius = 116, center = 110) {
  const angle = -Math.PI / 2 + (Math.PI * 2 * index) / total;
  return {
    x: center + Math.cos(angle) * radius,
    y: center + Math.sin(angle) * radius
  };
}

function renderProgressRadar(profile, comparison = null) {
  const spheres = profile?.spheres || [];
  if (!spheres.length) return "";

  const comparisonSpheres = comparison?.previous?.spheres || [];
  const comparisonPoints = comparisonSpheres.length ? radarPolygonPoints(comparisonSpheres) : "";
  const currentPoints = radarPolygonPoints(spheres);
  const rings = [2, 4, 6, 8, 10]
    .map((value) => {
      const points = spheres
        .map((_, index) => radarPoint(index, spheres.length, value))
        .map((point) => `${point.x.toFixed(1)},${point.y.toFixed(1)}`)
        .join(" ");
      return `<polygon class="radar-ring" points="${points}"></polygon>`;
    })
    .join("");
  const axes = spheres
    .map((sphere, index) => {
      const end = radarAxisEnd(index, spheres.length);
      const label = radarLabelPoint(index, spheres.length);
      const anchor = label.x < 96 ? "end" : label.x > 124 ? "start" : "middle";
      return `
        <line class="radar-axis" x1="110" y1="110" x2="${end.x.toFixed(1)}" y2="${end.y.toFixed(1)}"></line>
        <text class="radar-label" x="${label.x.toFixed(1)}" y="${label.y.toFixed(1)}" text-anchor="${anchor}">
          ${escapeHtml(shortSphereLabel(sphere.label))}
        </text>
      `;
    })
    .join("");

  return `
    <div class="radar-card" data-progress-radar="${escapeHtml(profile.kind)}">
      <svg class="radar-chart" viewBox="0 0 220 220" role="img" aria-label="Профиль прогресса ${escapeHtml(profile.id)}">
        ${rings}
        ${axes}
        ${comparisonPoints ? `<polygon class="radar-area radar-area-previous" points="${comparisonPoints}"></polygon>` : ""}
        <polygon class="radar-area radar-area-current" points="${currentPoints}"></polygon>
      </svg>
      <div class="radar-legend">
        <span><i class="legend-current"></i>${escapeHtml(profile.id)}</span>
        ${comparison?.previous ? `<span><i class="legend-previous"></i>${escapeHtml(comparison.previous.id)}</span>` : ""}
      </div>
    </div>
  `;
}

function shortSphereLabel(label) {
  return String(label)
    .replace("Здоровье / режим", "Здоровье")
    .replace("Здоровье / сон", "Здоровье")
    .replace("Отношения / личное", "Личное")
    .replace("GROW / система", "GROW");
}

function renderProgressHistoryStrip(history) {
  const items = history?.items || [];
  if (!items.length) return "";

  return `
    <div class="progress-history" aria-label="История прогресса">
      ${items
        .map((item, index) => {
          const delta = Number(item.comparison?.deltaXp || 0);
          const deltaClass = delta > 0 ? "positive" : delta < 0 ? "negative" : "";
          return `
            <button class="history-chip ${index === 0 ? "active" : ""}" type="button"
              data-history-jump="${escapeHtml(item.kind)}"
              data-history-id="${escapeHtml(item.id)}">
              <span>${escapeHtml(item.id)}</span>
              <strong>${Number(item.xp?.total || 0)} XP</strong>
              <em class="${deltaClass}">${delta > 0 ? "+" : ""}${delta}</em>
            </button>
          `;
        })
        .join("")}
    </div>
  `;
}

function renderGamificationSpheres(spheres) {
  if (!spheres.length) {
    return '<div class="empty-state">Сферы пока не рассчитаны.</div>';
  }

  return spheres
    .map((sphere) => {
      const score = Number(sphere.score || 0);
      return `
        <div class="sphere-row" data-gamification-sphere="${escapeHtml(sphere.id)}">
          <div class="sphere-row-head">
            <strong>${escapeHtml(sphere.label)}</strong>
            <span>${score}/10</span>
          </div>
          <div class="sphere-bar" aria-hidden="true">
            <div class="sphere-fill" style="width: ${score * 10}%"></div>
          </div>
          <div class="muted small">${escapeHtml(sphere.reason || "")}</div>
        </div>
      `;
    })
    .join("");
}

function renderWeakSpheres(spheres) {
  if (!spheres.length) {
    return '<div class="muted small">Нет явных провалов ниже нормы.</div>';
  }

  return spheres
    .map((sphere) => `<span class="weak-sphere">${escapeHtml(sphere.label)} · ${Number(sphere.score || 0)}/10</span>`)
    .join("");
}

function renderAchievements(achievements) {
  if (!achievements.length) {
    return '<div class="empty-state">Прорывы можно добавить вручную или закрыть важные пункты недели.</div>';
  }

  return achievements
    .map((achievement) => {
      const canDelete = achievement.source === "manual";
      return `
        <div class="achievement-item">
          <div>
            <strong>${escapeHtml(achievement.title)}</strong>
            <div class="muted small">${escapeHtml(directionById(achievement.direction).label)} · ${escapeHtml(achievement.kind)} · ${Number(achievement.xp || 0)} XP</div>
          </div>
          ${
            canDelete
              ? `<button class="secondary delete-button compact-button" type="button"
                  data-delete-achievement="${escapeHtml(achievement.id)}"
                  aria-label="Удалить прорыв: ${escapeHtml(achievement.title)}">×</button>`
              : ""
          }
        </div>
      `;
    })
    .join("");
}

function renderScoreInput(sphere) {
  return `
    <label>
      ${escapeHtml(sphere.label)}
      <span class="field-hint">Черновик ${Number(sphere.draft || 0)}/10</span>
      <input data-sphere-final="${escapeHtml(sphere.id)}" type="number" min="0" max="10" step="1"
        value="${escapeHtml(sphere.final === "" ? "" : sphere.final)}" placeholder="${Number(sphere.draft || 0)}" />
    </label>
  `;
}

function gamificationDirectionOptions(spheres, selectedId = "grow") {
  return spheres
    .map((sphere) => {
      const selected = sphere.id === selectedId ? "selected" : "";
      return `<option value="${escapeHtml(sphere.id)}" ${selected}>${escapeHtml(sphere.label)}</option>`;
    })
    .join("");
}

function achievementKindOptions(selectedId = "breakthrough") {
  return [
    ["baseline", "База"],
    ["breakthrough", "Прорыв"],
    ["discipline", "Ритм"],
    ["support", "Поддержка"]
  ]
    .map(([id, label]) => {
      const selected = id === selectedId ? "selected" : "";
      return `<option value="${id}" ${selected}>${label}</option>`;
    })
    .join("");
}

function renderPeriodItems(kind, items) {
  if (!items.length) {
    return '<div class="empty-state">План пока пуст.</div>';
  }

  return items
    .map((item) => {
      const isDone = item.status === "done";
      const isEditing =
        state.editingPeriodItem.kind === kind && state.editingPeriodItem.id === item.id;
      return `
        <div class="period-item ${isDone ? "done" : ""}" data-period-item="${item.id}" data-kind="${kind}" draggable="true">
          <button class="drag-handle" type="button" aria-label="Перетащить: ${escapeHtml(item.title)}">⋮⋮</button>
          <button class="complete-button" type="button" data-period-complete
            aria-label="${isDone ? "Вернуть в план" : "Отметить выполненным"}: ${escapeHtml(item.title)}">
            ${isDone ? "✓" : ""}
          </button>
          <div class="period-title">
            ${
              isEditing
                ? `<form class="period-title-edit" data-period-title-edit-form>
                    <input data-period-title-input type="text"
                      value="${escapeHtml(item.title)}" autocomplete="off" />
                  </form>`
                : `<button class="period-title-button" type="button" data-period-title-text>
                    ${escapeHtml(item.title)}
                  </button>`
            }
          </div>
          <select data-period-item-direction aria-label="Направление">${directionOptionsHtml(item.direction)}</select>
          <button class="secondary delete-button compact-button" type="button" data-period-delete
            aria-label="Удалить: ${escapeHtml(item.title)}">×</button>
        </div>
      `;
    })
    .join("");
}

function renderDirectionSummary(summary) {
  const items = Object.entries(summary.byDirection).filter(([, direction]) => direction.total > 0);
  if (!items.length) {
    return '<div class="muted">В этом периоде еще нет задач.</div>';
  }

  return items
    .map(([, direction]) => {
      return `
        <div class="direction-item">
          <strong>${escapeHtml(direction.label)}</strong>
          <span>${direction.done}/${direction.total} готово</span>
        </div>
      `;
    })
    .join("");
}

function renderTimeline() {
  const days = state.timelineScope === "month" ? state.monthDays : state.week?.days || [];
  const events = createTimelineEvents(days);
  const scopeLabel = state.timelineScope === "month" ? state.date.slice(0, 7) : state.week?.id || "";

  els.timelineView.innerHTML = `
    <div class="panel timeline-panel">
      <div class="panel-header">
        <div>
          <h2>Таймлайн</h2>
          <div class="muted small">${scopeLabel}</div>
        </div>
      </div>
      <div class="segmented-control" role="tablist" aria-label="Масштаб таймлайна">
        <button type="button" data-timeline-scope="week" class="${state.timelineScope === "week" ? "active" : ""}">Неделя</button>
        <button type="button" data-timeline-scope="month" class="${state.timelineScope === "month" ? "active" : ""}">Месяц</button>
      </div>
      <div class="timeline-list">
        ${renderTimelineEvents(events)}
      </div>
    </div>
  `;
}

function renderTimelineEvents(events) {
  if (!events.length) {
    return '<div class="empty-state">За выбранную неделю событий пока нет.</div>';
  }

  const byDate = new Map();
  for (const event of events) {
    if (!byDate.has(event.date)) byDate.set(event.date, []);
    byDate.get(event.date).push(event);
  }

  return [...byDate.entries()]
    .map(([date, dateEvents]) => {
      return `
        <section class="timeline-day">
          <h3>${date}</h3>
          ${dateEvents
            .map((event) => {
              const direction = event.direction ? directionById(event.direction).label : event.type;
              return `
                <div class="timeline-event">
                  <span>${escapeHtml(direction)}</span>
                  <strong>${escapeHtml(event.title)}</strong>
                </div>
              `;
            })
            .join("")}
        </section>
      `;
    })
    .join("");
}

function createTimelineEvents(days) {
  const events = [];

  for (const day of days) {
    for (const task of day.tasks) {
      if (task.status === "done") {
        events.push({
          date: day.date,
          type: "task",
          direction: task.direction,
          title: task.title
        });
      }
    }

    const workoutMinutes = Number(day.habits.workoutMinutes || 0);
    for (const habitId of HABIT_SELECTS) {
      if (day.habits[habitId] === "yes") {
        if (habitId === "gym" && workoutMinutes > 0) continue;
        const habit = state.meta.habits.find((item) => item.id === habitId);
        events.push({
          date: day.date,
          type: "habit",
          title: habit.label
        });
      }
    }

    if (workoutMinutes > 0) {
      events.push({
        date: day.date,
        type: "habit",
        title: `Тренировка: ${workoutMinutes} мин`
      });
    }

    const sexCount = Number(day.habits.sexCount || 0);
    if (sexCount > 0) {
      events.push({
        date: day.date,
        type: "habit",
        title: `Интимность: ${sexCount}`
      });
    }

    const oura = day.metrics.oura || {};
    for (const [field, label] of [
      ["readinessScore", "Readiness"],
      ["sleepScore", "Sleep"],
      ["activityScore", "Activity"]
    ]) {
      if (oura[field]) {
        events.push({
          date: day.date,
          type: "Oura",
          title: `${label}: ${oura[field]}`
        });
      }
    }
  }

  return events;
}

async function handlePeriodSubmit(event) {
  const form = event.target;
  if (form.matches("[data-achievement-form]")) {
    event.preventDefault();
    await addWeekAchievement(form);
    return;
  }

  if (form.matches("[data-period-title-edit-form]")) {
    event.preventDefault();
    await saveEditedPeriodItemTitle(form);
    return;
  }

  if (!form.matches("[data-period-form]")) return;
  event.preventDefault();

  const kind = form.dataset.periodForm;
  const title = form.querySelector("[data-period-title]").value.trim();
  const direction = form.querySelector("[data-period-direction]").value;
  if (!title) return;

  state.periods[kind] = await api(`/api/period/${kind}/${state.date}/items`, {
    method: "POST",
    body: JSON.stringify({ title, direction })
  });
  await refreshPeriodProgress(kind);
  renderPeriodView(kind);
}

async function handlePeriodClick(event) {
  if (event.target.matches("[data-save-review]")) {
    event.preventDefault();
    await saveWeekReview();
    return;
  }

  if (event.target.matches("[data-close-review]")) {
    event.preventDefault();
    await closeWeekReview();
    return;
  }

  const historyChip = event.target.closest("[data-history-jump]");
  if (historyChip) {
    event.preventDefault();
    const kind = historyChip.dataset.historyJump;
    const id = historyChip.dataset.historyId;
    if (kind === "week") {
      await jumpToDate(isoWeekIdToDate(id));
    } else if (kind === "month") {
      await jumpToDate(`${id}-01`);
    }
    return;
  }

  const deleteAchievementButton = event.target.closest("[data-delete-achievement]");
  if (deleteAchievementButton) {
    event.preventDefault();
    await deleteWeekAchievement(deleteAchievementButton.dataset.deleteAchievement);
    return;
  }

  const itemNode = event.target.closest("[data-period-item]");
  if (!itemNode) return;

  const kind = itemNode.dataset.kind;
  const item = state.periods[kind].items.find((entry) => entry.id === itemNode.dataset.periodItem);
  if (!item) return;

  if (event.target.matches("[data-period-title-text]")) {
    state.editingPeriodItem = { kind, id: item.id };
    renderPeriodView(kind);
    requestAnimationFrame(() => {
      const input = itemNode
        .closest("[data-view-panel]")
        ?.querySelector(`[data-period-item="${cssEscape(item.id)}"] [data-period-title-input]`);
      input?.focus();
      input?.select();
    });
    return;
  }

  if (event.target.matches("[data-period-delete]")) {
    state.periods[kind] = await api(`/api/period/${kind}/${state.date}/items/${item.id}`, {
      method: "DELETE"
    });
    if (state.editingPeriodItem.kind === kind && state.editingPeriodItem.id === item.id) {
      state.editingPeriodItem = { kind: "", id: "" };
    }
    await refreshPeriodProgress(kind);
    renderPeriodView(kind);
    return;
  }

  if (!event.target.matches("[data-period-complete]")) return;

  state.periods[kind] = await api(`/api/period/${kind}/${state.date}/items/${item.id}`, {
    method: "PATCH",
    body: JSON.stringify({ status: item.status === "done" ? "planned" : "done" })
  });
  await refreshPeriodProgress(kind);
  renderPeriodView(kind);
}

async function handlePeriodChange(event) {
  const itemNode = event.target.closest("[data-period-item]");
  if (!itemNode || !event.target.matches("[data-period-item-direction]")) return;

  const kind = itemNode.dataset.kind;
  state.periods[kind] = await api(`/api/period/${kind}/${state.date}/items/${itemNode.dataset.periodItem}`, {
    method: "PATCH",
    body: JSON.stringify({ direction: event.target.value })
  });
  await refreshPeriodProgress(kind);
  renderPeriodView(kind);
}

function handleTimelineClick(event) {
  const scopeButton = event.target.closest("[data-timeline-scope]");
  if (!scopeButton) return;
  state.timelineScope = scopeButton.dataset.timelineScope;
  renderTimeline();
}

async function addWeekAchievement(form) {
  const titleInput = form.querySelector("[data-achievement-title]");
  const title = titleInput.value.trim();
  if (!title) return;

  state.gamification.week = await api(`/api/gamification/week/${state.date}/achievements`, {
    method: "POST",
    body: JSON.stringify({
      title,
      direction: form.querySelector("[data-achievement-direction]").value,
      kind: form.querySelector("[data-achievement-kind]").value,
      xp: form.querySelector("[data-achievement-xp]").value
    })
  });
  await refreshProgress();
  renderPeriodView("week");
}

async function deleteWeekAchievement(achievementId) {
  if (!achievementId) return;
  state.gamification.week = await api(
    `/api/gamification/week/${state.date}/achievements/${encodeURIComponent(achievementId)}`,
    { method: "DELETE" }
  );
  await refreshProgress();
  renderPeriodView("week");
}

async function saveWeekReview() {
  state.gamification.week = await api(`/api/gamification/week/${state.date}`, {
    method: "PATCH",
    body: JSON.stringify(collectWeekReviewPatch())
  });
  await refreshProgress();
  renderPeriodView("week");
}

async function closeWeekReview() {
  await saveWeekReview();
  state.gamification.week = await api(`/api/gamification/week/${state.date}/close`, {
    method: "POST"
  });
  await refreshProgress();
  renderPeriodView("week");
}

function collectWeekReviewPatch() {
  const scores = {};
  els.weekView.querySelectorAll("[data-sphere-final]").forEach((input) => {
    scores[input.dataset.sphereFinal] = { final: input.value };
  });

  return {
    scores,
    notes: els.weekView.querySelector("[data-week-review-notes]")?.value || ""
  };
}

async function refreshWeekGamification() {
  const date = state.date;
  const loadVersion = ++state.loadVersion;
  const [weekGamification, progress] = await Promise.all([
    api(`/api/gamification/week/${date}`),
    loadProgressObjects(date)
  ]);
  if (loadVersion !== state.loadVersion || date !== state.date) return;

  state.gamification.week = weekGamification;
  state.progress = progress;
}

async function refreshProgress() {
  const date = state.date;
  const loadVersion = ++state.loadVersion;
  const progress = await loadProgressObjects(date);
  if (loadVersion !== state.loadVersion || date !== state.date) return;

  state.progress = progress;
}

async function refreshPeriodProgress(kind) {
  if (kind === "week") {
    await refreshWeekGamification();
    return;
  }
  await refreshProgress();
}

function isoWeekIdToDate(id) {
  const match = /^(\d{4})-W(\d{2})$/.exec(id);
  if (!match) return state.date;

  const year = Number(match[1]);
  const week = Number(match[2]);
  const jan4 = new Date(year, 0, 4);
  const day = jan4.getDay() || 7;
  const monday = new Date(year, 0, 4 - day + 1 + (week - 1) * 7);
  return formatIsoDate(monday);
}

function handlePeriodKeydown(event) {
  if (!event.target.matches("[data-period-title-input]") || event.key !== "Escape") return;
  event.preventDefault();
  const kind = event.target.closest("[data-period-item]")?.dataset.kind;
  state.editingPeriodItem = { kind: "", id: "" };
  if (kind) renderPeriodView(kind);
}

async function handlePeriodFocusOut(event) {
  if (!event.target.matches("[data-period-title-input]")) return;
  const form = event.target.closest("[data-period-title-edit-form]");
  window.setTimeout(async () => {
    if (!form.isConnected || form.dataset.saving === "true") return;
    await saveEditedPeriodItemTitle(form);
  }, 0);
}

function handlePeriodDragStart(event) {
  const itemNode = event.target.closest("[data-period-item]");
  if (!itemNode) return;

  state.draggedPeriodItem = {
    kind: itemNode.dataset.kind,
    id: itemNode.dataset.periodItem
  };
  event.dataTransfer.effectAllowed = "move";
  event.dataTransfer.setData("text/plain", itemNode.dataset.periodItem);
  itemNode.classList.add("dragging");
}

function handlePeriodDragEnd() {
  document.querySelectorAll(".dragging").forEach((node) => node.classList.remove("dragging"));
  state.draggedPeriodItem = { kind: "", id: "" };
}

function handlePeriodDragOver(event) {
  if (!state.draggedPeriodItem.id || !event.target.closest("[data-period-item]")) return;
  event.preventDefault();
  event.dataTransfer.dropEffect = "move";
}

async function handlePeriodDrop(event) {
  const draggedNode = getDraggedPeriodItemNode();
  if (!draggedNode) return;

  const targetNode = event.target.closest("[data-period-item]");
  if (!targetNode || targetNode === draggedNode || targetNode.dataset.kind !== state.draggedPeriodItem.kind) {
    return;
  }

  event.preventDefault();
  if (moveNodeNearTarget(draggedNode, targetNode, event)) {
    await savePeriodItemOrder(state.draggedPeriodItem.kind);
  }
}

function collectHabitFields() {
  const habits = {};
  for (const habitId of HABIT_SELECTS) {
    const select = els.habitList.querySelector(`[data-habit="${habitId}"]`);
    habits[habitId] = select?.value || "unknown";
  }
  habits.workoutMinutes = els.workoutMinutes?.value || "";
  habits.waterMl = els.waterMl?.value || "";
  habits.nutritionNote = els.nutritionNote?.value || "";
  habits.sexCount = els.sexCount?.value || "";
  return habits;
}

function collectDayFieldsPatch() {
  return {
    habits: collectHabitFields(),
    metrics: {
      energy: els.energy.value,
      productivity: els.productivity.value,
      oura: collectOuraFields()
    }
  };
}

function collectOuraFields() {
  return Object.fromEntries(OURA_FIELDS.map(([elementName, fieldName]) => [fieldName, els[elementName].value]));
}

async function saveEditedTaskTitle(form) {
  const taskId = form.closest("[data-task-node]")?.dataset.taskId;
  const input = form.querySelector("[data-task-title-input]");
  const title = input.value.trim();

  if (!taskId || form.dataset.saving === "true") return;
  form.dataset.saving = "true";

  if (!title) {
    state.editingTaskId = "";
    renderTasks();
    return;
  }

  state.day = await api(`/api/day/${state.date}/tasks/${taskId}`, {
    method: "PATCH",
    body: JSON.stringify({ title })
  });
  state.editingTaskId = "";
  await refreshAfterDayChange();
}

async function saveEditedPeriodItemTitle(form) {
  const itemNode = form.closest("[data-period-item]");
  const kind = itemNode?.dataset.kind;
  const itemId = itemNode?.dataset.periodItem;
  const input = form.querySelector("[data-period-title-input]");
  const title = input.value.trim();

  if (!kind || !itemId || form.dataset.saving === "true") return;
  form.dataset.saving = "true";

  if (!title) {
    state.editingPeriodItem = { kind: "", id: "" };
    renderPeriodView(kind);
    return;
  }

  state.periods[kind] = await api(`/api/period/${kind}/${state.date}/items/${itemId}`, {
    method: "PATCH",
    body: JSON.stringify({ title })
  });
  state.editingPeriodItem = { kind: "", id: "" };
  await refreshPeriodProgress(kind);
  renderPeriodView(kind);
}

async function saveTaskOrder() {
  state.day = await api(`/api/day/${state.date}/tasks/reorder`, {
    method: "POST",
    body: JSON.stringify({
      placements: collectTaskPlacementsFromDom()
    })
  });
  await refreshAfterDayChange();
}

function collectTaskPlacementsFromDom() {
  const placements = [];

  function visit(container, parentId) {
    const nodes = [...container.children].filter((node) => node.matches("[data-task-node]"));
    nodes.forEach((node, index) => {
      placements.push({
        id: node.dataset.taskId,
        parentId,
        sortOrder: (index + 1) * 1000
      });

      const childContainer = node.querySelector(`:scope > [data-parent-container="${node.dataset.taskId}"]`);
      if (childContainer) {
        visit(childContainer, node.dataset.taskId);
      }
    });
  }

  visit(els.taskList, "");
  return placements;
}

function getDraggedTaskNode() {
  if (!state.draggedTaskId) return null;
  return els.taskList.querySelector(`[data-task-node][data-task-id="${cssEscape(state.draggedTaskId)}"]`);
}

function getDraggedPeriodItemNode() {
  if (!state.draggedPeriodItem.id || !state.draggedPeriodItem.kind) return null;
  const view = state.draggedPeriodItem.kind === "week" ? els.weekView : els.monthView;
  return view.querySelector(`[data-period-item="${cssEscape(state.draggedPeriodItem.id)}"]`);
}

function moveNodeNearTarget(draggedNode, targetNode, event) {
  if (!targetNode || targetNode === draggedNode) return false;
  const container = targetNode.parentElement;
  if (!canMoveNode(draggedNode, container)) return false;

  const dropSurface = event.target.closest("[data-task-row]") || targetNode;
  const rect = dropSurface.getBoundingClientRect();
  const shouldPlaceAfter = event.clientY > rect.top + rect.height / 2;
  const referenceNode = shouldPlaceAfter ? targetNode.nextElementSibling : targetNode;

  if (referenceNode === draggedNode) return false;
  container.insertBefore(draggedNode, referenceNode);
  return true;
}

function canMoveNode(draggedNode, container) {
  return Boolean(container) && draggedNode !== container && !draggedNode.contains(container);
}

async function savePeriodItemOrder(kind) {
  state.periods[kind] = await api(`/api/period/${kind}/${state.date}/items/reorder`, {
    method: "POST",
    body: JSON.stringify({
      placements: collectPeriodPlacementsFromDom(kind)
    })
  });
  await refreshPeriodProgress(kind);
  renderPeriodView(kind);
}

function collectPeriodPlacementsFromDom(kind) {
  const view = kind === "week" ? els.weekView : els.monthView;
  return [...view.querySelectorAll("[data-period-item]")].map((node, index) => ({
    id: node.dataset.periodItem,
    sortOrder: (index + 1) * 1000
  }));
}

function findTask(taskId) {
  return state.day.tasks.find((task) => task.id === taskId);
}

function directionOptionsHtml(selectedId = "work") {
  return state.meta.directions
    .map((direction) => {
      const selected = direction.id === selectedId ? "selected" : "";
      return `<option value="${direction.id}" ${selected}>${escapeHtml(direction.label)}</option>`;
    })
    .join("");
}

function directionById(id) {
  return state.meta.directions.find((direction) => direction.id === id) || state.meta.directions.at(-1);
}

function summarizeDays(days) {
  const byDirection = Object.fromEntries(
    state.meta.directions.map((direction) => [
      direction.id,
      { label: direction.label, total: 0, done: 0, missed: 0, planned: 0 }
    ])
  );
  const totals = { total: 0, done: 0, missed: 0, planned: 0, completionRate: 0, workoutMinutes: 0 };

  for (const day of days) {
    totals.workoutMinutes += Number(day.habits?.workoutMinutes || 0);
    for (const task of day.tasks || []) {
      const status = task.status === "done" ? "done" : task.status === "missed" ? "missed" : "planned";
      const bucket = byDirection[task.direction] || byDirection.other;
      bucket.total += 1;
      bucket[status] += 1;
      totals.total += 1;
      totals[status] += 1;
    }
  }

  totals.completionRate = totals.total ? Math.round((totals.done / totals.total) * 100) : 0;
  return { byDirection, totals };
}

function formatDateTime(value) {
  return new Intl.DateTimeFormat("ru-RU", {
    dateStyle: "short",
    timeStyle: "short"
  }).format(new Date(value));
}

function datesInMonth(dateValue) {
  const [year, month] = dateValue.split("-").map(Number);
  const date = new Date(year, month - 1, 1);
  const dates = [];
  while (date.getMonth() === month - 1) {
    dates.push(formatDate(date));
    date.setDate(date.getDate() + 1);
  }
  return dates;
}

function formatDate(date) {
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0")
  ].join("-");
}

function cssEscape(value) {
  if (window.CSS?.escape) return window.CSS.escape(value);
  return String(value).replaceAll('"', '\\"');
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function showFatalError(error) {
  document.body.innerHTML = `<pre class="fatal-error">${escapeHtml(error.stack || error.message)}</pre>`;
}

init().catch(showFatalError);
