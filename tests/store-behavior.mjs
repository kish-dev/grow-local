import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { createStore } = require("../server/store.cjs");

async function createTempStore() {
  const repoRoot = await fs.mkdtemp(path.join(os.tmpdir(), "grow-store-"));
  return { repoRoot, store: createStore(repoRoot) };
}

test("normalizes directions with Mentoring label", async () => {
  const { store } = await createTempStore();
  const mentoring = store.directions.find((direction) => direction.id === "mentoring");
  assert.equal(mentoring.label, "Менторинг");
});

test("tracks training as a habit with optional duration minutes", async () => {
  const { store } = await createTempStore();
  const training = store.habits.find((habit) => habit.id === "gym");
  const duration = store.habits.find((habit) => habit.id === "workoutMinutes");

  assert.equal(training.label, "Тренировка");
  assert.equal(duration.label, "Минут тренировки");

  const day = await store.saveDay("2026-06-25", {
    habits: {
      gym: "yes",
      workoutMinutes: "47.8"
    }
  });

  assert.equal(day.habits.gym, "yes");
  assert.equal(day.habits.workoutMinutes, "47");
});

test("adds ordered tasks and nested subtasks", async () => {
  const { store } = await createTempStore();
  let day = await store.addTask("2026-06-25", { title: "Parent", direction: "grow" });
  const parent = day.tasks[0];

  day = await store.addTask("2026-06-25", {
    title: "Step one",
    parentId: parent.id
  });

  const child = day.tasks.find((task) => task.parentId === parent.id);
  assert.equal(child.title, "Step one");
  assert.equal(child.direction, "grow");
  assert.equal(child.sortOrder, 1000);
});

test("reorders tasks without changing completion state", async () => {
  const { store } = await createTempStore();
  let day = await store.addTask("2026-06-25", { title: "First", direction: "work" });
  day = await store.addTask("2026-06-25", { title: "Second", direction: "grow" });
  const first = day.tasks.find((task) => task.title === "First");
  const second = day.tasks.find((task) => task.title === "Second");

  day = await store.reorderTasks("2026-06-25", [
    { id: second.id, parentId: "", sortOrder: 1000 },
    { id: first.id, parentId: "", sortOrder: 2000 }
  ]);

  const topLevel = day.tasks.filter((task) => !task.parentId);
  assert.deepEqual(topLevel.map((task) => task.title), ["Second", "First"]);
});

test("saves wellness inputs and keeps compact Oura overview metrics", async () => {
  const { store } = await createTempStore();
  const day = await store.saveDay("2026-06-25", {
    habits: {
      alcohol: "yes",
      nicotine: "no",
      sexCount: "2",
      waterMl: "1850.7",
      nutritionNote: "Белок ок, без мусора"
    },
    metrics: {
      bedtime: "00:20",
      wakeTime: "08:40",
      oura: {
        readinessScore: "84",
        sleepScore: "91",
        activityScore: "76",
        activeCalories: "440",
        totalSleep: "7:45",
        bedtime: "00:10",
        wakeTime: "08:30",
        respiratoryRate: "14.2",
        note: "steady",
        workout: "strength",
        activityMinutes: "58",
        steps: "9200",
        restingHeartRate: "51",
        hrv: "67",
        temperatureDeviation: "-0.1",
        sleepEfficiency: "92"
      }
    }
  });

  assert.equal(day.habits.alcohol, "yes");
  assert.equal(day.habits.nicotine, "no");
  assert.equal(day.habits.sexCount, "2");
  assert.equal(day.habits.waterMl, "1850");
  assert.equal(day.habits.nutritionNote, "Белок ок, без мусора");
  assert.equal(day.metrics.bedtime, undefined);
  assert.equal(day.metrics.wakeTime, undefined);
  assert.deepEqual(Object.keys(day.metrics.oura), [
    "readinessScore",
    "sleepScore",
    "activityScore",
    "respiratoryRate",
    "activeCalories",
    "totalSleep",
    "bedtime",
    "wakeTime",
    "note"
  ]);
  assert.equal(day.metrics.oura.readinessScore, "84");
  assert.equal(day.metrics.oura.sleepScore, "91");
  assert.equal(day.metrics.oura.activityScore, "76");
  assert.equal(day.metrics.oura.activeCalories, "440");
  assert.equal(day.metrics.oura.totalSleep, "7:45");
  assert.equal(day.metrics.oura.bedtime, "00:10");
  assert.equal(day.metrics.oura.wakeTime, "08:30");
  assert.equal(day.metrics.oura.respiratoryRate, "14.2");
  assert.equal(day.metrics.oura.note, "steady");
  assert.equal(day.metrics.oura.workout, undefined);
  assert.equal(day.metrics.oura.activityMinutes, undefined);
  assert.equal(day.metrics.oura.steps, undefined);
  assert.equal(day.metrics.oura.restingHeartRate, undefined);
  assert.equal(day.metrics.oura.hrv, undefined);
  assert.equal(day.metrics.oura.temperatureDeviation, undefined);
  assert.equal(day.metrics.oura.sleepEfficiency, undefined);
});

test("loads editable week and month plans", async () => {
  const { store } = await createTempStore();
  const week = await store.addPeriodItem("week", "2026-06-25", {
    title: "Weekly focus",
    direction: "content"
  });
  const month = await store.addPeriodItem("month", "2026-06-25", {
    title: "Monthly focus",
    direction: "health"
  });

  assert.equal(week.items[0].title, "Weekly focus");
  assert.equal(month.items[0].title, "Monthly focus");
});

test("updates and deletes period plan items", async () => {
  const { store } = await createTempStore();
  let week = await store.addPeriodItem("week", "2026-06-25", {
    title: "Draft weekly focus",
    direction: "content"
  });
  const item = week.items[0];

  week = await store.updatePeriodItem("week", "2026-06-25", item.id, {
    title: "Edited weekly focus"
  });
  assert.equal(week.items[0].title, "Edited weekly focus");

  week = await store.deletePeriodItem("week", "2026-06-25", item.id);
  assert.equal(week.items.length, 0);
});

test("reorders period plan items", async () => {
  const { store } = await createTempStore();
  let week = await store.addPeriodItem("week", "2026-06-25", {
    title: "First focus",
    direction: "content"
  });
  week = await store.addPeriodItem("week", "2026-06-25", {
    title: "Second focus",
    direction: "grow"
  });
  week = await store.addPeriodItem("week", "2026-06-25", {
    title: "Third focus",
    direction: "health"
  });

  const first = week.items.find((item) => item.title === "First focus");
  const second = week.items.find((item) => item.title === "Second focus");
  const third = week.items.find((item) => item.title === "Third focus");

  week = await store.reorderPeriodItems("week", "2026-06-25", [
    { id: third.id, sortOrder: 1000 },
    { id: first.id, sortOrder: 2000 },
    { id: second.id, sortOrder: 3000 }
  ]);

  assert.deepEqual(week.items.map((item) => item.title), [
    "Third focus",
    "First focus",
    "Second focus"
  ]);
});

test("builds draft weekly gamification without task-count farming", async () => {
  const { store } = await createTempStore();

  for (let index = 0; index < 12; index += 1) {
    const day = await store.addTask("2026-06-25", {
      title: `Tiny work task ${index}`,
      direction: "work"
    });
    const task = day.tasks.find((entry) => entry.title === `Tiny work task ${index}`);
    await store.updateTask("2026-06-25", task.id, { status: "done" });
  }

  const review = await store.loadWeekGamification("2026-06-25");
  const work = review.spheres.find((sphere) => sphere.id === "work");

  assert.deepEqual(review.spheres.map((sphere) => sphere.id), [
    "work",
    "mentoring",
    "content",
    "health",
    "personal",
    "grow"
  ]);
  assert.equal(review.spheres.some((sphere) => sphere.id === "other"), false);
  assert.equal(review.status, "draft");
  assert.equal(Number.isInteger(review.xp.total), true);
  assert.ok(work.score < 10);
});

test("keeps empty weekly spheres at zero until evidence exists", async () => {
  const { store } = await createTempStore();

  const review = await store.loadWeekGamification("2026-06-25");

  assert.deepEqual(
    review.spheres.map((sphere) => sphere.score),
    [0, 0, 0, 0, 0, 0]
  );
  assert.equal(review.xp.total, 0);
});

test("uses completed important week items as breakthrough candidates", async () => {
  const { store } = await createTempStore();
  let week = await store.addPeriodItem("week", "2026-06-25", {
    title: "Record YouTube video",
    direction: "content",
    important: true
  });
  const item = week.items[0];

  week = await store.updatePeriodItem("week", "2026-06-25", item.id, {
    status: "done",
    important: true
  });

  const review = await store.loadWeekGamification("2026-06-25");
  const achievement = review.achievements.find((entry) => entry.title === "Record YouTube video");

  assert.equal(achievement.direction, "content");
  assert.equal(achievement.kind, "breakthrough");
  assert.equal(achievement.source, "period-item");
});

test("persists manual achievements and closes weekly review", async () => {
  const { store } = await createTempStore();

  let review = await store.addWeekAchievement("2026-06-25", {
    title: "Student received offer",
    direction: "mentoring",
    kind: "breakthrough",
    xp: 140
  });

  assert.equal(review.achievements.some((entry) => entry.title === "Student received offer"), true);
  assert.ok(review.xp.total >= 140);

  review = await store.saveWeekGamification("2026-06-25", {
    scores: {
      mentoring: { final: 8, reason: "Student offer breakthrough." }
    },
    notes: "Strong mentoring week."
  });
  assert.equal(review.spheres.find((sphere) => sphere.id === "mentoring").final, 8);
  assert.equal(review.notes, "Strong mentoring week.");

  review = await store.closeWeekGamification("2026-06-25");
  assert.equal(review.status, "closed");
  assert.match(review.closedAt, /^20\d\d-/);
});

test("calculates previous and next dates for day, week, and month navigation", async () => {
  const {
    addDaysIso,
    addWeeksIso,
    addMonthsIso,
    monthId,
    monthDates,
    periodRange
  } = require("../server/dates.cjs");

  assert.equal(addDaysIso("2026-06-26", -1), "2026-06-25");
  assert.equal(addDaysIso("2026-06-26", 1), "2026-06-27");
  assert.equal(addWeeksIso("2026-06-26", -1), "2026-06-19");
  assert.equal(addWeeksIso("2026-06-26", 1), "2026-07-03");
  assert.equal(addMonthsIso("2026-01-31", 1), "2026-02-28");
  assert.equal(addMonthsIso("2026-03-31", -1), "2026-02-28");
  assert.equal(monthId("2026-06-26"), "2026-06");
  assert.deepEqual(monthDates("2026-02-12").slice(0, 3), ["2026-02-01", "2026-02-02", "2026-02-03"]);
  assert.deepEqual(monthDates("2026-02-12").slice(-1), ["2026-02-28"]);
  assert.deepEqual(periodRange("week", "2026-06-26"), {
    id: "2026-W26",
    startDate: "2026-06-22",
    endDate: "2026-06-28"
  });
  assert.deepEqual(periodRange("month", "2026-06-26"), {
    id: "2026-06",
    startDate: "2026-06-01",
    endDate: "2026-06-30"
  });
});

test("builds comparable week and month progress profiles", async () => {
  const { store } = await createTempStore();

  let day = await store.addTask("2026-06-25", { title: "Ship work task", direction: "work" });
  const workTask = day.tasks.find((task) => task.title === "Ship work task");
  await store.updateTask("2026-06-25", workTask.id, { status: "done" });

  day = await store.addTask("2026-06-26", { title: "Publish content", direction: "content", important: true });
  const contentTask = day.tasks.find((task) => task.title === "Publish content");
  await store.updateTask("2026-06-26", contentTask.id, { status: "done" });

  await store.saveDay("2026-06-27", {
    habits: { gym: "yes", walk: "yes", workoutMinutes: "60" },
    metrics: { oura: { totalSleep: "7:20" } }
  });

  const week = await store.loadProgressProfile("week", "2026-06-26");
  const month = await store.loadProgressProfile("month", "2026-06-26");

  assert.equal(week.kind, "week");
  assert.equal(week.id, "2026-W26");
  assert.equal(month.kind, "month");
  assert.equal(month.id, "2026-06");
  assert.deepEqual(week.spheres.map((sphere) => sphere.id), [
    "work",
    "mentoring",
    "content",
    "health",
    "personal",
    "grow"
  ]);
  assert.equal(week.spheres.find((sphere) => sphere.id === "work").score >= 5, true);
  assert.equal(month.spheres.find((sphere) => sphere.id === "content").score >= 5, true);
  assert.equal(month.spheres.find((sphere) => sphere.id === "health").score >= 5, true);
});

test("loads progress history with previous period comparison", async () => {
  const { store } = await createTempStore();

  let previous = await store.addTask("2026-06-18", { title: "Previous week task", direction: "work" });
  await store.updateTask("2026-06-18", previous.tasks[0].id, { status: "done" });

  let current = await store.addTask("2026-06-25", { title: "Current week task", direction: "content" });
  await store.updateTask("2026-06-25", current.tasks[0].id, { status: "done" });

  const history = await store.loadProgressHistory("week", "2026-06-26", 2);

  assert.equal(history.kind, "week");
  assert.deepEqual(history.items.map((item) => item.id), ["2026-W26", "2026-W25"]);
  assert.equal(history.items[0].comparison.previous.id, "2026-W25");
  assert.equal(history.items[0].comparison.deltaBySphere.work <= 0, true);
  assert.equal(history.items[0].comparison.deltaBySphere.content >= 0, true);
});

test("clamps progress history limit as an integer item count", async () => {
  const { store } = await createTempStore();

  assert.equal((await store.loadProgressHistory("week", "2026-06-26", 0)).items.length, 1);
  assert.equal((await store.loadProgressHistory("week", "2026-06-26", 1.1)).items.length, 1);
  assert.equal((await store.loadProgressHistory("week", "2026-06-26", "")).items.length, 8);
  assert.equal((await store.loadProgressHistory("week", "2026-06-26", "   ")).items.length, 8);
  assert.equal((await store.loadProgressHistory("week", "2026-06-26", null)).items.length, 8);
  assert.equal((await store.loadProgressHistory("week", "2026-06-26", "bad")).items.length, 8);
  assert.equal((await store.loadProgressHistory("week", "2026-06-26", 99)).items.length, 24);
});

test("compares single returned history item with hidden previous period", async () => {
  const { store } = await createTempStore();

  let previous = await store.addTask("2026-06-18", { title: "Previous week task", direction: "work" });
  await store.updateTask("2026-06-18", previous.tasks[0].id, { status: "done" });

  let current = await store.addTask("2026-06-25", { title: "Current week task", direction: "content" });
  await store.updateTask("2026-06-25", current.tasks[0].id, { status: "done" });

  const history = await store.loadProgressHistory("week", "2026-06-26", 1);

  assert.equal(history.items.length, 1);
  assert.equal(history.items[0].id, "2026-W26");
  assert.equal(history.items[0].comparison.previous.id, "2026-W25");
  assert.equal(history.items[0].comparison.deltaBySphere.work <= 0, true);
  assert.equal(history.items[0].comparison.deltaBySphere.content >= 0, true);
});
