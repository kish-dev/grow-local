const crypto = require("node:crypto");
const fs = require("node:fs/promises");
const path = require("node:path");
const {
  addMonthsIso,
  addWeeksIso,
  assertDate,
  datesInIsoWeek,
  isoWeekId,
  monthDates,
  monthId
} = require("./dates.cjs");
const {
  buildProgressProfile,
  buildWeekGamification,
  compareProgressProfiles,
  normalizeAchievement,
  normalizeWeekReview
} = require("./gamification.cjs");

const DIRECTIONS = [
  { id: "work", label: "Работа" },
  { id: "mentoring", label: "Менторинг" },
  { id: "content", label: "Контент" },
  { id: "health", label: "Здоровье / сон" },
  { id: "personal", label: "Отношения / личное" },
  { id: "grow", label: "GROW / система" },
  { id: "other", label: "Другое" }
];

const HABITS = [
  { id: "phoneBoundary", label: "Телефон в 23:00" },
  { id: "gym", label: "Тренировка" },
  { id: "walk", label: "Прогулка" },
  { id: "alcohol", label: "Алкоголь" },
  { id: "nicotine", label: "Никотин" },
  { id: "workoutMinutes", label: "Минут тренировки" },
  { id: "waterMl", label: "Вода, мл" },
  { id: "nutritionNote", label: "Питание" },
  { id: "sexCount", label: "Интимность" }
];

const OURA_FIELDS = [
  "readinessScore",
  "sleepScore",
  "activityScore",
  "respiratoryRate",
  "activeCalories",
  "totalSleep",
  "bedtime",
  "wakeTime",
  "note"
];

function defaultOuraMetrics() {
  return Object.fromEntries(OURA_FIELDS.map((field) => [field, ""]));
}

function defaultHabits() {
  return {
    phoneBoundary: "unknown",
    gym: "unknown",
    walk: "unknown",
    alcohol: "unknown",
    nicotine: "unknown",
    workoutMinutes: "",
    waterMl: "",
    nutritionNote: "",
    sexCount: ""
  };
}

function defaultMetrics() {
  return {
    energy: "",
    productivity: "",
    oura: defaultOuraMetrics()
  };
}

function defaultDay(date) {
  return {
    date,
    tasks: [],
    habits: defaultHabits(),
    metrics: defaultMetrics(),
    notes: {
      morning: "",
      evening: ""
    },
    updatedAt: new Date().toISOString()
  };
}

function createStore(repoRoot) {
  const growRoot = path.join(repoRoot, "data", "grow");
  const daysRoot = path.join(growRoot, "days");
  const weeksRoot = path.join(growRoot, "weeks");
  const monthsRoot = path.join(growRoot, "months");
  const weekReviewsRoot = path.join(growRoot, "reviews", "weeks");
  const dayWriteQueues = new Map();

  async function ensureDirs() {
    await Promise.all([
      fs.mkdir(daysRoot, { recursive: true }),
      fs.mkdir(weeksRoot, { recursive: true }),
      fs.mkdir(monthsRoot, { recursive: true }),
      fs.mkdir(weekReviewsRoot, { recursive: true })
    ]);
  }

  function dayPath(date) {
    assertDate(date);
    return path.join(daysRoot, `${date}.json`);
  }

  function periodPath(kind, date) {
    const id = periodId(kind, date);
    const root = kind === "week" ? weeksRoot : monthsRoot;
    return path.join(root, `${id}.json`);
  }

  function weekReviewPath(date) {
    assertDate(date);
    return path.join(weekReviewsRoot, `${isoWeekId(date)}.json`);
  }

  async function readJson(filePath, fallback) {
    try {
      const raw = await fs.readFile(filePath, "utf8");
      return JSON.parse(raw);
    } catch (error) {
      if (error.code === "ENOENT") return fallback;
      throw error;
    }
  }

  async function writeJson(filePath, value) {
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    const tmpPath = `${filePath}.${process.pid}.${crypto.randomUUID()}.tmp`;
    const formatted = `${JSON.stringify(value, null, 2)}\n`;
    await fs.writeFile(tmpPath, formatted, "utf8");
    await renameWithRetry(tmpPath, filePath);
  }

  async function renameWithRetry(tmpPath, filePath) {
    for (let attempt = 0; attempt < 8; attempt += 1) {
      try {
        await fs.rename(tmpPath, filePath);
        return;
      } catch (error) {
        if (!["EPERM", "EACCES"].includes(error.code) || attempt === 7) {
          throw error;
        }
        await delay(25 * (attempt + 1));
      }
    }
  }

  function delay(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  async function loadDay(date) {
    assertDate(date);
    await ensureDirs();
    const day = await readJson(dayPath(date), defaultDay(date));
    return normalizeDay(day, date);
  }

  async function saveDay(date, patch) {
    assertDate(date);
    return enqueueDayWrite(date, async () => {
      const current = await loadDay(date);
      const metricsPatch = patch.metrics || {};
      const next = normalizeDay(
        {
          ...current,
          ...patch,
          date,
          habits: { ...current.habits, ...(patch.habits || {}) },
          metrics: {
            ...current.metrics,
            ...metricsPatch,
            oura: {
              ...current.metrics.oura,
              ...(metricsPatch.oura || {})
            }
          },
          notes: { ...current.notes, ...(patch.notes || {}) },
          tasks: patch.tasks || current.tasks,
          updatedAt: new Date().toISOString()
        },
        date
      );
      await writeJson(dayPath(date), next);
      return next;
    });
  }

  function enqueueDayWrite(date, operation) {
    const previous = dayWriteQueues.get(date) || Promise.resolve();
    const next = previous.catch(() => {}).then(operation);
    const queued = next.finally(() => {
      if (dayWriteQueues.get(date) === queued) {
        dayWriteQueues.delete(date);
      }
    });

    dayWriteQueues.set(date, queued);

    return next;
  }

  async function addTask(date, input) {
    const day = await loadDay(date);
    const parentId = String(input.parentId || "");
    const parent = parentId ? day.tasks.find((item) => item.id === parentId) : null;

    if (parentId && !parent) {
      throw new Error(`Parent task not found: ${parentId}`);
    }

    const title = String(input.title || "").trim();
    if (!title) {
      throw new Error("Task title is required.");
    }

    const task = normalizeTask({
      id: crypto.randomUUID(),
      title,
      direction: parent ? parent.direction : normalizeDirection(input.direction),
      status: "planned",
      parentId,
      sortOrder: nextSortOrder(day.tasks, parentId),
      important: Boolean(input.important),
      createdAt: new Date().toISOString(),
      completedAt: "",
      missedAt: ""
    });

    day.tasks.push(task);
    return saveDay(date, { tasks: day.tasks });
  }

  async function updateTask(date, taskId, patch) {
    const day = await loadDay(date);
    const task = day.tasks.find((item) => item.id === taskId);

    if (!task) {
      throw new Error(`Task not found: ${taskId}`);
    }

    if (patch.title !== undefined) task.title = String(patch.title).trim();
    if (patch.direction !== undefined) task.direction = normalizeDirection(patch.direction);
    if (patch.important !== undefined) task.important = Boolean(patch.important);
    if (patch.status !== undefined) {
      task.status = normalizeStatus(patch.status);
      task.completedAt = task.status === "done" ? new Date().toISOString() : "";
      task.missedAt = task.status === "missed" ? new Date().toISOString() : "";
    }

    return saveDay(date, { tasks: day.tasks });
  }

  async function reorderTasks(date, placements) {
    const day = await loadDay(date);
    const byId = new Map(day.tasks.map((task) => [task.id, task]));

    for (const placement of placements) {
      const task = byId.get(placement.id);
      if (!task) continue;

      const parentId = String(placement.parentId || "");
      if (parentId && !byId.has(parentId)) {
        throw new Error(`Parent task not found: ${parentId}`);
      }
      if (parentId === task.id) {
        throw new Error("Task cannot be its own parent.");
      }

      task.parentId = parentId;
      task.sortOrder = normalizeSortOrder(placement.sortOrder);
      if (parentId) {
        task.direction = byId.get(parentId).direction;
      }
    }

    return saveDay(date, { tasks: day.tasks });
  }

  async function deleteTask(date, taskId) {
    const day = await loadDay(date);
    const idsToDelete = collectDescendantIds(day.tasks, taskId);
    idsToDelete.add(taskId);
    const tasks = day.tasks.filter((task) => !idsToDelete.has(task.id));
    return saveDay(date, { tasks });
  }

  async function loadWeek(date) {
    const dates = datesInIsoWeek(date);
    const days = await Promise.all(dates.map(loadDay));
    const summary = summarizeDays(days);

    return {
      id: isoWeekId(date),
      dates,
      days,
      summary
    };
  }

  async function loadPeriod(kind, date) {
    await ensureDirs();
    const id = periodId(kind, date);
    const period = await readJson(periodPath(kind, date), defaultPeriod(id));
    return normalizePeriod(period, id);
  }

  async function savePeriod(kind, date, patch) {
    const current = await loadPeriod(kind, date);
    const id = periodId(kind, date);
    const next = normalizePeriod(
      {
        ...current,
        ...patch,
        id,
        items: patch.items || current.items,
        updatedAt: new Date().toISOString()
      },
      id
    );
    await writeJson(periodPath(kind, date), next);
    return next;
  }

  async function addPeriodItem(kind, date, input) {
    const period = await loadPeriod(kind, date);
    const title = String(input.title || "").trim();
    if (!title) {
      throw new Error("Period item title is required.");
    }

    period.items.push(
      normalizePeriodItem({
        id: crypto.randomUUID(),
        title,
        direction: normalizeDirection(input.direction),
        status: "planned",
        important: Boolean(input.important),
        sortOrder: nextSortOrder(period.items, ""),
        createdAt: new Date().toISOString(),
        completedAt: ""
      })
    );

    return savePeriod(kind, date, { items: period.items });
  }

  async function updatePeriodItem(kind, date, itemId, patch) {
    const period = await loadPeriod(kind, date);
    const item = period.items.find((entry) => entry.id === itemId);

    if (!item) {
      throw new Error(`Period item not found: ${itemId}`);
    }

    if (patch.title !== undefined) item.title = String(patch.title).trim();
    if (patch.direction !== undefined) item.direction = normalizeDirection(patch.direction);
    if (patch.important !== undefined) item.important = Boolean(patch.important);
    if (patch.status !== undefined) {
      item.status = normalizePeriodStatus(patch.status);
      item.completedAt = item.status === "done" ? new Date().toISOString() : "";
    }
    if (patch.sortOrder !== undefined) item.sortOrder = normalizeSortOrder(patch.sortOrder);

    return savePeriod(kind, date, { items: period.items });
  }

  async function loadWeekGamification(date) {
    const week = await loadWeek(date);
    const period = await loadPeriod("week", date);
    const savedReview = await readJson(weekReviewPath(date), defaultWeekReview(week.id));
    return buildWeekGamification({ week, period, savedReview });
  }

  async function loadDaysForPeriod(kind, date) {
    if (kind === "week") {
      return Promise.all(datesInIsoWeek(date).map(loadDay));
    }
    if (kind === "month") {
      return Promise.all(monthDates(date).map(loadDay));
    }
    throw new Error(`Invalid period kind: ${kind}`);
  }

  async function loadProgressProfile(kind, date) {
    assertDate(date);
    const days = await loadDaysForPeriod(kind, date);
    const period = await loadPeriod(kind, date);
    const id = kind === "week" ? isoWeekId(date) : monthId(date);
    const savedReview =
      kind === "week" ? await readJson(weekReviewPath(date), defaultWeekReview(id)) : defaultWeekReview(id);
    return buildProgressProfile({ kind, id, days, period, savedReview });
  }

  function shiftPeriodDate(kind, date, offset) {
    if (kind === "week") return addWeeksIso(date, offset);
    if (kind === "month") return addMonthsIso(date, offset);
    throw new Error(`Invalid period kind: ${kind}`);
  }

  async function loadProgressHistory(kind, date, limit = 8) {
    assertDate(date);
    const parsedLimit =
      limit === null || limit === undefined || (typeof limit === "string" && !limit.trim())
        ? 8
        : Number(limit);
    const integerLimit = Number.isFinite(parsedLimit) ? Math.floor(parsedLimit) : 8;
    const safeLimit = Math.max(1, Math.min(24, integerLimit));
    const profiles = [];

    for (let index = 0; index < safeLimit + 1; index += 1) {
      profiles.push(await loadProgressProfile(kind, shiftPeriodDate(kind, date, -index)));
    }

    return {
      kind,
      selectedDate: date,
      items: profiles.slice(0, safeLimit).map((profile, index) => ({
        ...profile,
        comparison: compareProgressProfiles(profile, profiles[index + 1] || null)
      }))
    };
  }

  async function saveWeekGamification(date, patch) {
    const week = await loadWeek(date);
    const current = normalizeWeekReview(
      await readJson(weekReviewPath(date), defaultWeekReview(week.id)),
      week.id
    );
    const next = normalizeWeekReview(
      {
        ...current,
        ...patch,
        id: week.id,
        scores: mergeWeekScores(current.scores, patch.scores || {}),
        achievements: patch.achievements || current.achievements
      },
      week.id
    );

    await writeJson(weekReviewPath(date), next);
    return loadWeekGamification(date);
  }

  async function addWeekAchievement(date, input) {
    const week = await loadWeek(date);
    const current = normalizeWeekReview(
      await readJson(weekReviewPath(date), defaultWeekReview(week.id)),
      week.id
    );
    const achievement = normalizeAchievement({
      id: crypto.randomUUID(),
      ...input,
      source: "manual",
      createdAt: new Date().toISOString()
    });

    if (!achievement.title) {
      throw new Error("Achievement title is required.");
    }

    await writeJson(
      weekReviewPath(date),
      normalizeWeekReview(
        {
          ...current,
          achievements: [...current.achievements, achievement]
        },
        week.id
      )
    );
    return loadWeekGamification(date);
  }

  async function deleteWeekAchievement(date, achievementId) {
    const week = await loadWeek(date);
    const current = normalizeWeekReview(
      await readJson(weekReviewPath(date), defaultWeekReview(week.id)),
      week.id
    );

    await writeJson(
      weekReviewPath(date),
      normalizeWeekReview(
        {
          ...current,
          achievements: current.achievements.filter((achievement) => achievement.id !== achievementId)
        },
        week.id
      )
    );
    return loadWeekGamification(date);
  }

  async function closeWeekGamification(date) {
    return saveWeekGamification(date, {
      status: "closed",
      closedAt: new Date().toISOString()
    });
  }

  async function deletePeriodItem(kind, date, itemId) {
    const period = await loadPeriod(kind, date);
    const items = period.items.filter((entry) => entry.id !== itemId);

    if (items.length === period.items.length) {
      throw new Error(`Period item not found: ${itemId}`);
    }

    return savePeriod(kind, date, { items });
  }

  async function reorderPeriodItems(kind, date, placements) {
    const period = await loadPeriod(kind, date);
    const byId = new Map(period.items.map((item) => [item.id, item]));

    for (const placement of placements) {
      const item = byId.get(placement.id);
      if (!item) continue;
      item.sortOrder = normalizeSortOrder(placement.sortOrder);
    }

    return savePeriod(kind, date, { items: period.items });
  }

  return {
    addWeekAchievement,
    addPeriodItem,
    addTask,
    deletePeriodItem,
    deleteTask,
    deleteWeekAchievement,
    directions: DIRECTIONS,
    habits: HABITS,
    loadDay,
    loadPeriod,
    loadProgressHistory,
    loadProgressProfile,
    loadWeek,
    loadWeekGamification,
    repoRoot,
    reorderPeriodItems,
    reorderTasks,
    saveDay,
    savePeriod,
    saveWeekGamification,
    closeWeekGamification,
    updatePeriodItem,
    updateTask
  };
}

function normalizeDay(day, date) {
  const defaults = defaultDay(date);
  const normalized = {
    ...defaults,
    ...day,
    date,
    habits: normalizeHabits(day.habits || {}),
    metrics: normalizeMetrics(day.metrics || {}),
    notes: { ...defaults.notes, ...(day.notes || {}) },
    tasks: Array.isArray(day.tasks)
      ? sortTasks(day.tasks.map((task, index) => normalizeTask(task, index)))
      : [],
    updatedAt: day.updatedAt || new Date().toISOString()
  };

  return normalized;
}

function normalizeHabits(habits) {
  const normalized = defaultHabits();
  normalized.phoneBoundary = normalizeHabitValue(habits.phoneBoundary);
  normalized.gym = normalizeHabitValue(habits.gym);
  normalized.walk = normalizeHabitValue(habits.walk);
  normalized.alcohol = normalizeHabitValue(habits.alcohol);
  normalized.nicotine = normalizeHabitValue(habits.nicotine);
  normalized.workoutMinutes = normalizeCount(habits.workoutMinutes);
  normalized.waterMl = normalizeCount(habits.waterMl);
  normalized.nutritionNote = stringValue(habits.nutritionNote);

  if (habits.sexCount !== undefined) {
    normalized.sexCount = normalizeCount(habits.sexCount);
  } else if (habits.sex === "yes") {
    normalized.sexCount = "1";
  } else {
    normalized.sexCount = "";
  }

  return normalized;
}

function normalizeMetrics(metrics) {
  const defaults = defaultMetrics();
  const oura = {
    ...defaults.oura,
    bedtime: metrics.bedtime,
    wakeTime: metrics.wakeTime,
    ...(metrics.oura || {})
  };

  return {
    energy: stringValue(metrics.energy),
    productivity: stringValue(metrics.productivity),
    oura: Object.fromEntries(
      OURA_FIELDS.map((field) => [field, stringValue(oura[field])])
    )
  };
}

function normalizeTask(task, index = 0) {
  return {
    id: task.id || crypto.randomUUID(),
    title: String(task.title || "").trim(),
    direction: normalizeDirection(task.direction),
    status: normalizeStatus(task.status),
    parentId: String(task.parentId || ""),
    sortOrder: normalizeSortOrder(task.sortOrder, (index + 1) * 1000),
    important: Boolean(task.important),
    createdAt: task.createdAt || new Date().toISOString(),
    completedAt: task.completedAt || "",
    missedAt: task.missedAt || ""
  };
}

function normalizeDirection(value) {
  return DIRECTIONS.some((direction) => direction.id === value) ? value : "other";
}

function normalizeStatus(value) {
  return ["planned", "done", "missed"].includes(value) ? value : "planned";
}

function normalizePeriodStatus(value) {
  return ["planned", "done"].includes(value) ? value : "planned";
}

function normalizeHabitValue(value) {
  return ["unknown", "yes", "no"].includes(value) ? value : "unknown";
}

function normalizeCount(value) {
  if (value === "" || value === null || value === undefined) return "";
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0) return "";
  return String(Math.floor(number));
}

function normalizeSortOrder(value, fallback = 1000) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : fallback;
}

function stringValue(value) {
  return value === null || value === undefined ? "" : String(value);
}

function sortTasks(tasks) {
  return [...tasks].sort((left, right) => {
    if ((left.parentId || "") !== (right.parentId || "")) {
      return String(left.parentId || "").localeCompare(String(right.parentId || ""));
    }
    return left.sortOrder - right.sortOrder || left.createdAt.localeCompare(right.createdAt);
  });
}

function nextSortOrder(items, parentId) {
  const siblings = items.filter((item) => (item.parentId || "") === parentId);
  const max = siblings.reduce((largest, item) => Math.max(largest, Number(item.sortOrder) || 0), 0);
  return max + 1000;
}

function collectDescendantIds(tasks, parentId) {
  const ids = new Set();
  let changed = true;

  while (changed) {
    changed = false;
    for (const task of tasks) {
      if (!ids.has(task.id) && (task.parentId === parentId || ids.has(task.parentId))) {
        ids.add(task.id);
        changed = true;
      }
    }
  }

  return ids;
}

function defaultPeriod(id) {
  return {
    id,
    items: [],
    updatedAt: new Date().toISOString()
  };
}

function normalizePeriod(period, id) {
  return {
    ...defaultPeriod(id),
    ...period,
    id,
    items: Array.isArray(period.items)
      ? [...period.items.map(normalizePeriodItem)].sort(sortPeriodItems)
      : [],
    updatedAt: period.updatedAt || new Date().toISOString()
  };
}

function normalizePeriodItem(item, index = 0) {
  return {
    id: item.id || crypto.randomUUID(),
    title: String(item.title || "").trim(),
    direction: normalizeDirection(item.direction),
    status: normalizePeriodStatus(item.status),
    important: Boolean(item.important),
    sortOrder: normalizeSortOrder(item.sortOrder, (index + 1) * 1000),
    createdAt: item.createdAt || new Date().toISOString(),
    completedAt: item.completedAt || ""
  };
}

function defaultWeekReview(id) {
  return {
    id,
    status: "draft",
    scores: {},
    achievements: [],
    notes: "",
    closedAt: ""
  };
}

function mergeWeekScores(current, patch) {
  return Object.fromEntries(
    Object.entries(current).map(([direction, score]) => [
      direction,
      {
        ...score,
        ...(patch[direction] || {})
      }
    ])
  );
}

function sortPeriodItems(left, right) {
  return left.sortOrder - right.sortOrder || left.createdAt.localeCompare(right.createdAt);
}

function periodId(kind, date) {
  assertPeriodKind(kind);
  assertDate(date);
  return kind === "week" ? isoWeekId(date) : date.slice(0, 7);
}

function assertPeriodKind(kind) {
  if (!["week", "month"].includes(kind)) {
    throw new Error(`Invalid period kind: ${kind}`);
  }
}

function summarizeDays(days) {
  const byDirection = Object.fromEntries(
    DIRECTIONS.map((direction) => [
      direction.id,
      { label: direction.label, total: 0, done: 0, missed: 0, planned: 0 }
    ])
  );

  const totals = { total: 0, done: 0, missed: 0, planned: 0, completionRate: 0 };

  for (const day of days) {
    for (const task of day.tasks) {
      const bucket = byDirection[task.direction] || byDirection.other;
      bucket.total += 1;
      bucket[task.status] += 1;
      totals.total += 1;
      totals[task.status] += 1;
    }
  }

  totals.completionRate = totals.total ? Math.round((totals.done / totals.total) * 100) : 0;

  return {
    totals,
    byDirection
  };
}

module.exports = {
  createStore,
  DIRECTIONS,
  HABITS
};
