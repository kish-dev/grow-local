const GAMIFICATION_SPHERES = [
  { id: "work", label: "Работа" },
  { id: "mentoring", label: "Менторинг" },
  { id: "content", label: "Контент" },
  { id: "health", label: "Здоровье / режим" },
  { id: "personal", label: "Отношения / личное" },
  { id: "grow", label: "GROW / система" }
];

const ACHIEVEMENT_KINDS = ["baseline", "breakthrough", "discipline", "support"];

function buildWeekGamification({ week, period, savedReview }) {
  const saved = normalizeWeekReview(savedReview, week.id);
  const periodAchievements = collectPeriodAchievements(period.items || []);
  const manualAchievements = saved.achievements.filter((achievement) => achievement.source === "manual");
  const achievements = [...periodAchievements, ...manualAchievements];
  const spheres = GAMIFICATION_SPHERES.map((sphere) =>
    buildSphereScore(sphere, week.days || [], period.items || [], achievements, saved.scores[sphere.id])
  );
  const xp = calculateXp(spheres, achievements);

  return {
    id: week.id,
    status: saved.status,
    spheres,
    xp,
    level: calculateLevel(xp.total),
    weakSpheres: spheres
      .filter((sphere) => sphere.score < 5)
      .sort((left, right) => left.score - right.score)
      .slice(0, 2),
    achievements,
    notes: saved.notes,
    closedAt: saved.closedAt
  };
}

function buildProgressProfile({ kind, id, days, period, savedReview = {} }) {
  const saved = normalizeWeekReview(savedReview, id);
  const periodAchievements = collectPeriodAchievements(period.items || []);
  const manualAchievements = saved.achievements.filter((achievement) => achievement.source === "manual");
  const achievements = [...periodAchievements, ...manualAchievements];
  const spheres = GAMIFICATION_SPHERES.map((sphere) =>
    buildSphereScore(sphere, days || [], period.items || [], achievements, saved.scores[sphere.id])
  );
  const xp = calculateXp(spheres, achievements);

  return {
    kind,
    id,
    status: saved.status,
    spheres,
    xp,
    level: calculateLevel(xp.total),
    weakSpheres: spheres
      .filter((sphere) => sphere.score < 5)
      .sort((left, right) => left.score - right.score)
      .slice(0, 2),
    achievements,
    notes: saved.notes,
    closedAt: saved.closedAt
  };
}

function compareProgressProfiles(current, previous) {
  const previousById = new Map((previous?.spheres || []).map((sphere) => [sphere.id, sphere]));
  const deltaBySphere = Object.fromEntries(
    (current.spheres || []).map((sphere) => [
      sphere.id,
      sphere.score - Number(previousById.get(sphere.id)?.score || 0)
    ])
  );

  return {
    previous: previous
      ? {
          id: previous.id,
          kind: previous.kind,
          xp: previous.xp,
          spheres: previous.spheres
        }
      : null,
    deltaXp: Number(current.xp?.total || 0) - Number(previous?.xp?.total || 0),
    deltaBySphere
  };
}

function collectPeriodAchievements(items) {
  return items
    .filter((item) => item.status === "done" && item.important)
    .map((item) => ({
      id: `period-${item.id}`,
      title: item.title,
      direction: normalizeSphereId(item.direction),
      kind: "breakthrough",
      source: "period-item",
      xp: 100,
      createdAt: item.completedAt || item.createdAt || ""
    }));
}

function buildSphereScore(sphere, days, periodItems, achievements, savedScore) {
  const tasks = days.flatMap((day) => day.tasks || []).filter((task) => task.direction === sphere.id);
  const doneTasks = tasks.filter((task) => task.status === "done");
  const importantDoneTasks = doneTasks.filter((task) => task.important);
  const spherePeriodItems = periodItems.filter((item) => item.direction === sphere.id);
  const donePeriodItems = spherePeriodItems.filter((item) => item.status === "done");
  const sphereAchievements = achievements.filter((achievement) => achievement.direction === sphere.id);
  const hasBreakthrough = sphereAchievements.some((achievement) => achievement.kind === "breakthrough");
  let draft = 0;
  let reason = "Нет подтверждённых результатов по сфере на этой неделе.";

  if (sphere.id === "health") {
    const rhythm = collectHealthRhythm(days);
    const rhythmSignals = [rhythm.workouts > 0, rhythm.walks >= 3, rhythm.sleepDays > 0].filter(Boolean)
      .length;
    draft = rhythmSignals === 0 ? 0 : 3 + rhythmSignals;
    if (rhythm.workouts > 0) draft += 1;
    if (rhythmSignals >= 2) {
      reason = "Есть факты по тренировкам, прогулкам или сну.";
    } else if (rhythmSignals === 1) {
      reason = "Есть один ритм-сигнал, но baseline ещё не закрыт.";
    }
  } else if (doneTasks.length || donePeriodItems.length || sphereAchievements.length) {
    draft = 5;
    reason = "Есть базовое движение по сфере.";
  }

  if (donePeriodItems.length) {
    draft += 1;
    reason = "Выполнены недельные фокусы по сфере.";
  }

  if (importantDoneTasks.length || hasBreakthrough) {
    draft += 2;
    reason = "Есть важный результат или прорыв по сфере.";
  }

  if (sphere.id === "work" && !hasBreakthrough && !importantDoneTasks.length) {
    draft = Math.min(draft, 6);
    if (doneTasks.length > 5) {
      reason = "Много рабочих задач засчитано как объём, но без прорыва оценка ограничена.";
    }
  }

  draft = clampScore(draft);
  const final = normalizeOptionalScore(savedScore?.final);
  const score = final ?? draft;

  return {
    id: sphere.id,
    label: sphere.label,
    draft,
    final: final ?? "",
    score,
    reason: savedScore?.reason || reason,
    facts: {
      doneTasks: doneTasks.length,
      donePeriodItems: donePeriodItems.length,
      achievements: sphereAchievements.length
    }
  };
}

function collectHealthRhythm(days) {
  return days.reduce(
    (summary, day) => {
      const habits = day.habits || {};
      const oura = day.metrics?.oura || {};
      if (habits.gym === "yes" || Number(habits.workoutMinutes || 0) > 0) summary.workouts += 1;
      if (habits.walk === "yes") summary.walks += 1;
      if (sleepHours(oura.totalSleep) >= 7) summary.sleepDays += 1;
      return summary;
    },
    { workouts: 0, walks: 0, sleepDays: 0 }
  );
}

function sleepHours(value) {
  if (!value) return 0;
  const [hours, minutes = "0"] = String(value).split(":");
  const parsedHours = Number(hours);
  const parsedMinutes = Number(minutes);
  if (!Number.isFinite(parsedHours) || !Number.isFinite(parsedMinutes)) return 0;
  return parsedHours + parsedMinutes / 60;
}

function calculateXp(spheres, achievements) {
  const baseline = spheres.filter((sphere) => sphere.score >= 5).length * 20;
  const impact = achievements.reduce((total, achievement) => total + achievement.xp, 0);
  const discipline = spheres.find((sphere) => sphere.id === "health")?.score >= 5 ? 40 : 0;

  return {
    baseline,
    impact,
    discipline,
    total: baseline + impact + discipline
  };
}

function calculateLevel(totalXp) {
  const level = Math.floor(totalXp / 500) + 1;
  return {
    level,
    currentXp: totalXp,
    nextLevelXp: level * 500,
    progress: Math.min(100, Math.round(((totalXp % 500) / 500) * 100))
  };
}

function normalizeWeekReview(review = {}, id = "") {
  return {
    id: String(review.id || id),
    status: review.status === "closed" ? "closed" : "draft",
    scores: normalizeScores(review.scores || {}),
    achievements: Array.isArray(review.achievements)
      ? review.achievements.map(normalizeAchievement).filter((achievement) => achievement.title)
      : [],
    notes: stringValue(review.notes),
    closedAt: stringValue(review.closedAt)
  };
}

function normalizeScores(scores) {
  return Object.fromEntries(
    GAMIFICATION_SPHERES.map((sphere) => {
      const score = scores[sphere.id] || {};
      return [
        sphere.id,
        {
          final: normalizeOptionalScore(score.final),
          reason: stringValue(score.reason)
        }
      ];
    })
  );
}

function normalizeAchievement(input = {}) {
  return {
    id: stringValue(input.id),
    title: stringValue(input.title).trim(),
    direction: normalizeSphereId(input.direction),
    kind: ACHIEVEMENT_KINDS.includes(input.kind) ? input.kind : "support",
    source: input.source === "period-item" || input.source === "system" ? input.source : "manual",
    xp: normalizeXp(input.xp),
    createdAt: stringValue(input.createdAt)
  };
}

function normalizeSphereId(value) {
  return GAMIFICATION_SPHERES.some((sphere) => sphere.id === value) ? value : "grow";
}

function normalizeOptionalScore(value) {
  if (value === "" || value === null || value === undefined) return null;
  return clampScore(value);
}

function clampScore(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return 0;
  return Math.max(0, Math.min(10, Math.round(number)));
}

function normalizeXp(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0) return 0;
  return Math.floor(number);
}

function stringValue(value) {
  return value === null || value === undefined ? "" : String(value);
}

module.exports = {
  GAMIFICATION_SPHERES,
  buildProgressProfile,
  buildWeekGamification,
  compareProgressProfiles,
  normalizeAchievement,
  normalizeWeekReview,
  calculateLevel
};
