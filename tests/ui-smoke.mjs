import os from "node:os";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { chromium } from "playwright";

const require = createRequire(import.meta.url);
const { startServer } = require("../server/index.cjs");

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const appRoot = path.resolve(__dirname, "..");
const repoRoot = await fs.mkdtemp(path.join(os.tmpdir(), "grow-ui-"));
const rendererRoot = path.join(appRoot, "renderer");
const testDate = "2099-01-02";
const previousDate = "2099-01-01";
const testDayPath = path.join(repoRoot, "data", "grow", "days", `${testDate}.json`);
const previousDayPath = path.join(repoRoot, "data", "grow", "days", `${previousDate}.json`);
const testWeekPath = path.join(repoRoot, "data", "grow", "weeks", "2099-W01.json");
const testMonthPath = path.join(repoRoot, "data", "grow", "months", "2099-01.json");
const testWeekReviewPath = path.join(repoRoot, "data", "grow", "reviews", "weeks", "2099-W01.json");
const screenshotPath = path.join(appRoot, "dist", "ui-smoke.png");

let serverHandle;
let browser;
let heldWeekGamificationLoad = null;

try {
  await fs.mkdir(path.dirname(screenshotPath), { recursive: true });

  serverHandle = await startServer({ repoRoot, rendererRoot });
  browser = await chromium.launch({ headless: true });

  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  await page.route("**/api/meta", async (route) => {
    const response = await route.fetch();
    const meta = await response.json();
    meta.today = testDate;
    meta.habits = meta.habits.filter((habit) => !["alcohol", "nicotine"].includes(habit.id));
    await route.fulfill({ response, json: meta });
  });
  await page.route(`**/api/gamification/week/${testDate}`, async (route) => {
    if (!heldWeekGamificationLoad || heldWeekGamificationLoad.captured || route.request().method() !== "GET") {
      await route.continue();
      return;
    }

    const hold = heldWeekGamificationLoad;
    hold.captured = true;
    const response = await route.fetch();
    const body = await response.body();
    hold.resolveCaptured();
    await hold.release;
    await route.fulfill({ response, body });
  });
  await page.goto(serverHandle.url, { waitUntil: "networkidle" });

  await selectDate(page, testDate);
  await waitForPeriodDate(page, testDate, testDate);
  await page.waitForFunction(() => !document.body.classList.contains("is-editing-past"));
  await page.waitForSelector("#task-list .empty-state");
  await page.click("#previous-period-button");
  await waitForPeriodDate(page, "2099-01-01", "2099-01-01");
  await page.click("#next-period-button");
  await waitForPeriodDate(page, testDate, testDate);

  await selectDate(page, previousDate);
  await waitForPeriodDate(page, previousDate, previousDate);
  await page.fill("#task-title", "Yesterday correction");
  await page.selectOption("#task-direction", "health");
  await page.click('#task-form button[type="submit"]');
  await page.waitForSelector("text=Yesterday correction");
  await clickTaskAction(page, "Yesterday correction", "[data-task-complete]");
  await page.waitForFunction(() => document.body.classList.contains("is-editing-past"));
  await page.click('[data-view="week"]');
  await page.waitForSelector('[data-progress-radar="week"]');
  await page.waitForFunction(() =>
    [...document.querySelectorAll('[data-gamification-sphere]')].some((node) =>
      node.textContent.includes("Здоровье") && node.textContent.includes("/10")
    )
  );
  await selectDate(page, testDate);
  await waitForPeriodDate(page, testDate, "2099-W01");
  await page.click('[data-view="day"]');
  await page.waitForSelector('#view-day:not([hidden])');
  await page.waitForFunction(() => !document.body.classList.contains("is-editing-past"));

  await page.waitForFunction(() =>
    [...document.querySelectorAll("#task-direction option")].some(
      (option) => option.textContent === "Менторинг"
    )
  );
  await page.waitForFunction(() => document.querySelector("#habit-gym")?.closest(".habit-row")?.textContent.includes("Тренировка"));
  await page.waitForSelector("#workout-minutes");
  await page.waitForSelector("#water-ml");
  await page.waitForSelector("#nutrition-note");
  await page.fill("#task-title", "UI smoke task");
  await page.selectOption("#task-direction", "grow");
  await page.check("#task-important");
  await page.click('#task-form button[type="submit"]');
  await page.waitForSelector("text=UI smoke task");

  await clickTaskAction(page, "UI smoke task", "[data-task-important]");
  await waitForTaskPatch(page, testDate, "UI smoke task", (task) => task.important === false);
  await clickTaskAction(page, "UI smoke task", "[data-task-important]");
  await waitForTaskPatch(page, testDate, "UI smoke task", (task) => task.important === true);

  await editTaskTitle(page, "UI smoke task", "Edited UI smoke task");
  await waitForTaskPatch(page, testDate, "Edited UI smoke task", (task) => task.important === true);

  await clickTaskAction(page, "Edited UI smoke task", "[data-task-complete]");
  await page.waitForFunction(() => document.querySelector("#day-completion")?.textContent === "100%");

  await clickTaskAction(page, "Edited UI smoke task", "[data-add-step]");
  await page.fill('[data-step-input]', "Smoke subtask");
  await page.press("[data-step-input]", "Enter");
  await page.waitForSelector("text=Smoke subtask");
  await editTaskTitle(page, "Smoke subtask", "Edited smoke subtask");
  await page.waitForSelector("text=Edited smoke subtask");

  const dropZoneCount = await page.locator(".drop-zone").count();
  if (dropZoneCount !== 0) {
    throw new Error(`Task list should not show level labels; found ${dropZoneCount} drop zones.`);
  }

  await page.fill("#task-title", "Drag reorder task");
  await page.selectOption("#task-direction", "content");
  await page.click('#task-form button[type="submit"]');
  await page.waitForSelector("text=Drag reorder task");

  await dragTaskNearTarget(page, "Drag reorder task", "Edited UI smoke task", "before");
  await waitForTaskOrder(page, testDate, ["Drag reorder task", "Edited UI smoke task"]);
  await dragTaskNearTarget(page, "Drag reorder task", "Edited UI smoke task", "after");
  await waitForTaskOrder(page, testDate, ["Edited UI smoke task", "Drag reorder task"]);

  await page.selectOption("#habit-alcohol", "yes");
  await page.selectOption("#habit-nicotine", "no");
  await page.selectOption("#habit-gym", "yes");
  await page.fill("#workout-minutes", "47");
  await page.fill("#sex-count", "2");
  await page.fill("#water-ml", "1850");
  await page.fill("#nutrition-note", "Белок ок, без мусора");
  await expectNoElement(page, "#oura-workout");
  await expectNoElement(page, "#oura-activity-minutes");
  await expectNoElement(page, "#oura-steps");
  await expectNoElement(page, "#oura-resting-heart-rate");
  await expectNoElement(page, "#oura-hrv");
  await expectNoElement(page, "#oura-temperature-deviation");
  await expectNoElement(page, "#oura-sleep-efficiency");
  await page.fill("#oura-readiness-score", "84");
  await page.fill("#oura-sleep-score", "91");
  await page.fill("#oura-activity-score", "76");
  await page.fill("#oura-active-calories", "440");
  await page.fill("#oura-total-sleep", "7:45");
  await page.fill("#oura-bedtime", "00:10");
  await page.fill("#oura-wake-time", "08:30");
  await page.fill("#oura-note", "steady");
  await waitForDayWellness(page, testDate);
  await page.reload({ waitUntil: "networkidle" });
  await page.waitForSelector("#date-input");
  await selectDate(page, testDate);
  await page.waitForSelector("text=Edited UI smoke task");
  await waitForDomWellness(page, testDate);

  await page.click('[data-view="week"]');
  await page.waitForSelector('#view-week:not([hidden])');
  await waitForPeriodLabel(page, "2099-W01");
  await page.click("#previous-period-button");
  await waitForPeriodDate(page, "2098-12-26", "2098-W52");
  await page.click("#next-period-button");
  await waitForPeriodDate(page, testDate, "2099-W01");
  await page.waitForSelector('#view-week:has-text("Прокачка недели")');
  await page.waitForSelector('[data-gamification-sphere="work"]');
  await page.waitForSelector("#week-xp-total");
  await page.waitForSelector('[data-progress-radar="week"]');
  await page.waitForSelector(".radar-area-current");
  await page.waitForSelector(".radar-area-previous", { state: "attached" });
  await page.waitForSelector("#view-week .progress-history");
  await page.waitForSelector("#view-week .history-chip");
  await page.click("#view-week .history-chip:not(.active)");
  await waitForPeriodLabel(page, "2098-W52");
  await selectDate(page, testDate);
  await waitForPeriodDate(page, testDate, "2099-W01");
  await expectNoHorizontalOverflow(page, { width: 1280, height: 900 });
  await page.setViewportSize({ width: 1440, height: 1000 });
  const staleWeekLoad = armHeldWeekGamificationLoad();
  await startSameDateLoad(page, testDate);
  await staleWeekLoad.capturedPromise;
  await page.fill("[data-achievement-title]", "Smoke breakthrough");
  await page.selectOption("[data-achievement-direction]", "content");
  await page.selectOption("[data-achievement-kind]", "breakthrough");
  await page.fill("[data-achievement-xp]", "80");
  await page.click("[data-add-achievement]");
  await page.waitForSelector("text=Smoke breakthrough");
  staleWeekLoad.releaseHeld();
  await waitForSameDateLoadFinished(page);
  await page.waitForSelector("text=Smoke breakthrough");
  const staleRefresh = await armHeldWeekGamificationApi(page, testDate);
  await startRefreshAfterDayChange(page);
  await staleRefresh.capturedPromise;
  await page.fill("[data-achievement-title]", "Refresh-safe breakthrough");
  await page.selectOption("[data-achievement-direction]", "health");
  await page.selectOption("[data-achievement-kind]", "discipline");
  await page.fill("[data-achievement-xp]", "45");
  await page.evaluate(async () => {
    const form = document.querySelector("[data-achievement-form]");
    if (!form) throw new Error("Unable to find achievement form.");
    const title = form.querySelector("[data-achievement-title]")?.value?.trim();
    if (!title) throw new Error("Refresh-safe achievement title was not filled.");
    await window.addWeekAchievement(form);
  });
  await page.waitForSelector("text=Refresh-safe breakthrough");
  await staleRefresh.releaseHeld();
  await waitForRefreshAfterDayChangeFinished(page);
  await page.waitForSelector("text=Refresh-safe breakthrough");
  await page.fill('[data-sphere-final="content"]', "8");
  await page.click("[data-save-review]");
  await page.reload({ waitUntil: "networkidle" });
  await page.waitForSelector("#date-input");
  await selectDate(page, testDate);
  await waitForPeriodDate(page, testDate, testDate);
  await page.click('[data-view="week"]');
  await page.waitForSelector("text=Smoke breakthrough");
  await page.waitForFunction(() => document.querySelector('[data-sphere-final="content"]')?.value === "8");
  await page.click("[data-close-review]");
  await page.waitForSelector('#view-week:has-text("Итог недели закрыт")');
  await addPeriodItem(page, "week", "Weekly plan item", "content");
  await addPeriodItem(page, "week", "Second weekly plan item", "grow");
  await dragPeriodItemNearTarget(page, "week", "Second weekly plan item", "Weekly plan item", "before");
  await waitForPeriodOrder(page, "week", testDate, ["Second weekly plan item", "Weekly plan item"]);
  await editPeriodItemTitle(page, "week", "Weekly plan item", "Edited weekly plan item");
  await waitForPeriodItem(page, "week", testDate, "Edited weekly plan item");
  await deletePeriodItem(page, "week", "Edited weekly plan item");
  await waitForPeriodItemDeleted(page, "week", testDate, "Edited weekly plan item");
  await deletePeriodItem(page, "week", "Second weekly plan item");
  await waitForPeriodItemDeleted(page, "week", testDate, "Second weekly plan item");
  await page.waitForSelector('#view-week:has-text("Тренировки: 47 мин")');
  await page.click('[data-view="month"]');
  await page.waitForSelector('#view-month:not([hidden])');
  await waitForPeriodLabel(page, "2099-01");
  await page.waitForSelector('[data-progress-radar="month"]');
  await page.waitForSelector('#view-month:has-text("Профиль месяца")');
  await page.waitForSelector("#view-month .progress-history");
  await page.click("#previous-period-button");
  await waitForPeriodDate(page, "2098-12-02", "2098-12");
  await page.click("#next-period-button");
  await waitForPeriodDate(page, testDate, "2099-01");
  await selectDate(page, "2099-01-31");
  await waitForPeriodDate(page, "2099-01-31", "2099-01");
  await page.click("#next-period-button");
  await waitForPeriodDate(page, "2099-02-28", "2099-02");
  await selectDate(page, testDate);
  await waitForPeriodDate(page, testDate, "2099-01");
  await addPeriodItem(page, "month", "Monthly plan item", "grow");
  await addPeriodItem(page, "month", "Second monthly plan item", "content");
  await dragPeriodItemNearTarget(page, "month", "Monthly plan item", "Second monthly plan item", "after");
  await waitForPeriodOrder(page, "month", testDate, ["Second monthly plan item", "Monthly plan item"]);
  await editPeriodItemTitle(page, "month", "Monthly plan item", "Edited monthly plan item");
  await waitForPeriodItem(page, "month", testDate, "Edited monthly plan item");
  await deletePeriodItem(page, "month", "Edited monthly plan item");
  await waitForPeriodItemDeleted(page, "month", testDate, "Edited monthly plan item");
  await deletePeriodItem(page, "month", "Second monthly plan item");
  await waitForPeriodItemDeleted(page, "month", testDate, "Second monthly plan item");
  await page.click('[data-view="timeline"]');
  await page.waitForSelector('#view-timeline:not([hidden])');
  await waitForPeriodLabel(page, "2099-W01");
  await page.click("#previous-period-button");
  await waitForPeriodDate(page, "2098-12-26", "2098-W52");
  await page.click("#next-period-button");
  await waitForPeriodDate(page, testDate, "2099-W01");
  await page.waitForSelector('[data-timeline-scope="week"].active');
  await page.click('[data-timeline-scope="month"]');
  await page.waitForSelector('[data-timeline-scope="month"].active');
  await page.waitForSelector('#view-timeline .timeline-event:has-text("Edited UI smoke task")');
  await expectTopbarFits(page, { width: 760, height: 900 });
  await page.setViewportSize({ width: 1440, height: 1000 });

  const result = {
    title: await page.textContent("h1"),
    dayCompletion: await page.textContent("#day-completion"),
    alcohol: await page.inputValue("#habit-alcohol"),
    nicotine: await page.inputValue("#habit-nicotine"),
    training: await page.inputValue("#habit-gym"),
    workoutMinutes: await page.inputValue("#workout-minutes"),
    sexCount: await page.inputValue("#sex-count"),
    waterMl: await page.inputValue("#water-ml"),
    nutritionNote: await page.inputValue("#nutrition-note"),
    ouraReadiness: await page.inputValue("#oura-readiness-score"),
    ouraSleep: await page.inputValue("#oura-sleep-score"),
    ouraActivity: await page.inputValue("#oura-activity-score"),
    ouraActiveCalories: await page.inputValue("#oura-active-calories"),
    ouraTotalSleep: await page.inputValue("#oura-total-sleep"),
    ouraBedtime: await page.inputValue("#oura-bedtime"),
    ouraWakeTime: await page.inputValue("#oura-wake-time"),
    ouraNote: await page.inputValue("#oura-note"),
    screenshotPath
  };

  await page.screenshot({ path: screenshotPath, fullPage: true });
  console.log(JSON.stringify(result, null, 2));
} finally {
  if (browser) {
    await browser.close();
  }

  if (serverHandle?.server) {
    await new Promise((resolve) => serverHandle.server.close(resolve));
  }

  await fs.rm(repoRoot, { recursive: true, force: true });
}

async function expectNoElement(page, selector) {
  const count = await page.locator(selector).count();
  if (count !== 0) {
    throw new Error(`Expected ${selector} to be absent, found ${count}.`);
  }
}

async function expectTopbarFits(page, viewport) {
  await page.setViewportSize(viewport);
  await page.waitForFunction(() => {
    const topbar = document.querySelector(".topbar");
    const controls = document.querySelector(".date-controls");
    if (!topbar || !controls) return false;
    const topbarBox = topbar.getBoundingClientRect();
    const controlsBox = controls.getBoundingClientRect();
    return topbar.scrollWidth <= topbar.clientWidth + 1 &&
      controls.scrollWidth <= controls.clientWidth + 1 &&
      controlsBox.right <= topbarBox.right + 1;
  });
}

async function expectNoHorizontalOverflow(page, viewport) {
  await page.setViewportSize(viewport);
  await page.waitForFunction(() => {
    const root = document.documentElement;
    const body = document.body;
    return root.scrollWidth <= root.clientWidth + 1 && body.scrollWidth <= body.clientWidth + 1;
  });
}

async function fetchApiJson(page, apiPath) {
  return page.evaluate(async (pathName) => {
    const response = await fetch(pathName);
    return response.json();
  }, apiPath);
}

async function waitForApiCondition(page, description, readState, predicate) {
  const deadline = Date.now() + 5000;
  let lastState;

  while (Date.now() < deadline) {
    lastState = await readState();
    if (predicate(lastState)) {
      return lastState;
    }
    await page.waitForTimeout(100);
  }

  throw new Error(`Timed out waiting for ${description}. Last API state: ${JSON.stringify(lastState)}.`);
}

async function selectDate(page, date) {
  const responsePromise = page.waitForResponse(
    (response) => response.url().endsWith(`/api/day/${date}`) && response.request().method() === "GET"
  );
  await page.evaluate((nextDate) => {
    const input = document.querySelector("#date-input");
    if (!input) throw new Error("Unable to find date input.");
    input.value = nextDate;
    input.dispatchEvent(new Event("change", { bubbles: true }));
  }, date);
  await responsePromise;
}

async function waitForPeriodDate(page, date, labelText) {
  await waitForDateValue(page, date);
  await waitForPeriodLabel(page, labelText);
}

async function waitForDateValue(page, date) {
  await page.waitForFunction(
    (expectedDate) => document.querySelector("#date-input")?.value === expectedDate,
    date
  );
}

async function waitForPeriodLabel(page, text) {
  await page.waitForFunction((expectedText) => {
    const label = document.querySelector("#period-label");
    const activeView = document.querySelector("[data-view-panel]:not([hidden])");
    return Boolean(label?.textContent.includes(expectedText) && activeView);
  }, text);
}

function armHeldWeekGamificationLoad() {
  if (heldWeekGamificationLoad) {
    throw new Error("A held week gamification load is already armed.");
  }

  let resolveCaptured;
  let resolveRelease;
  const capturedPromise = new Promise((resolve) => {
    resolveCaptured = resolve;
  });
  const release = new Promise((resolve) => {
    resolveRelease = resolve;
  });

  heldWeekGamificationLoad = {
    captured: false,
    capturedPromise,
    release,
    releaseHeld: () => {
      heldWeekGamificationLoad = null;
      resolveRelease();
    },
    resolveCaptured
  };
  return heldWeekGamificationLoad;
}

async function armHeldWeekGamificationApi(page, date) {
  await page.evaluate((targetDate) => {
    if (window.__smokeHeldApiActive) {
      throw new Error("A held API load is already armed.");
    }

    window.__smokeHeldApiActive = true;
    window.__smokeHeldApiCaptured = false;
    const originalApi = window.api;
    let releaseHeldApi;
    const releasePromise = new Promise((resolve) => {
      releaseHeldApi = resolve;
    });

    window.__smokeReleaseHeldApi = () => {
      releaseHeldApi();
    };

    window.api = async function heldApi(apiPath, options = {}) {
      const method = (options.method || "GET").toUpperCase();
      if (!window.__smokeHeldApiCaptured && apiPath === `/api/gamification/week/${targetDate}` && method === "GET") {
        window.__smokeHeldApiCaptured = true;
        const payload = await originalApi(apiPath, options);
        await releasePromise;
        window.api = originalApi;
        window.__smokeHeldApiActive = false;
        return payload;
      }

      return originalApi(apiPath, options);
    };
  }, date);

  return {
    capturedPromise: page.waitForFunction(() => window.__smokeHeldApiCaptured === true),
    releaseHeld: () => page.evaluate(() => window.__smokeReleaseHeldApi())
  };
}

async function startSameDateLoad(page, date) {
  await page.evaluate((targetDate) => {
    window.__smokeSameDateLoadFinished = false;
    window.__smokeSameDateLoadError = "";
    window.loadDate(targetDate)
      .catch((error) => {
        window.__smokeSameDateLoadError = error?.message || String(error);
      })
      .finally(() => {
        window.__smokeSameDateLoadFinished = true;
      });
  }, date);
}

async function startRefreshAfterDayChange(page) {
  await page.evaluate(() => {
    window.__smokeRefreshAfterDayChangeFinished = false;
    window.__smokeRefreshAfterDayChangeError = "";
    window.refreshAfterDayChange()
      .catch((error) => {
        window.__smokeRefreshAfterDayChangeError = error?.message || String(error);
      })
      .finally(() => {
        window.__smokeRefreshAfterDayChangeFinished = true;
      });
  });
}

async function waitForSameDateLoadFinished(page) {
  await page.waitForFunction(() => window.__smokeSameDateLoadFinished === true);
  const error = await page.evaluate(() => window.__smokeSameDateLoadError);
  if (error) {
    throw new Error(`Held same-date load failed: ${error}`);
  }
}

async function waitForRefreshAfterDayChangeFinished(page) {
  await page.waitForFunction(() => window.__smokeRefreshAfterDayChangeFinished === true);
  const error = await page.evaluate(() => window.__smokeRefreshAfterDayChangeError);
  if (error) {
    throw new Error(`Held refreshAfterDayChange failed: ${error}`);
  }
}

async function clickTaskAction(page, title, selector) {
  await page.evaluate(
    ({ title, selector }) => {
      function taskNodeByTitle(taskTitle) {
        return [...document.querySelectorAll("[data-task-node]")].find((node) => {
          const row = node.querySelector(":scope > [data-task-row]");
          const label = row?.querySelector("[data-task-title], .task-title span")?.textContent?.trim();
          return label === taskTitle;
        });
      }

      const node = taskNodeByTitle(title);
      const target = node?.querySelector(`:scope > [data-task-row] ${selector}`);
      if (!target) throw new Error(`Unable to click ${selector} for "${title}".`);
      target.click();
    },
    { title, selector }
  );
}

async function editTaskTitle(page, fromTitle, toTitle) {
  await page.evaluate((title) => {
    function taskNodeByTitle(taskTitle) {
      return [...document.querySelectorAll("[data-task-node]")].find((node) => {
        const row = node.querySelector(":scope > [data-task-row]");
        const label = row?.querySelector("[data-task-title], .task-title span")?.textContent?.trim();
        return label === taskTitle;
      });
    }

    const target = taskNodeByTitle(title)?.querySelector(":scope > [data-task-row] [data-task-title]");
    if (!target) throw new Error(`Unable to edit "${title}".`);
    target.click();
  }, fromTitle);

  await page.fill("[data-task-title-input]", toTitle);
  await page.press("[data-task-title-input]", "Enter");
  await page.waitForSelector(`text=${toTitle}`);
}

async function waitForTaskPatch(page, date, title, predicate) {
  await waitForApiCondition(
    page,
    `task "${title}" patch`,
    () => fetchApiJson(page, `/api/day/${date}`),
    (day) => {
      const task = day.tasks.find((item) => item.title === title);
      return Boolean(task && predicate(task));
    }
  );
}

async function dragTaskNearTarget(page, draggedTitle, targetTitle, placement) {
  await page.evaluate(
    ({ draggedTitle, targetTitle, placement }) => {
      function taskNodeByTitle(title) {
        return [...document.querySelectorAll("[data-task-node]")].find((node) => {
          const row = node.querySelector(":scope > [data-task-row]");
          const label = row?.querySelector(".task-title span")?.textContent?.trim();
          return label === title;
        });
      }

      const draggedNode = taskNodeByTitle(draggedTitle);
      const targetNode = taskNodeByTitle(targetTitle);
      const source = draggedNode?.querySelector(":scope > [data-task-row]");
      const target = targetNode?.querySelector(":scope > [data-task-row]");

      if (!source || !target) {
        throw new Error(`Unable to drag "${draggedTitle}" ${placement} "${targetTitle}".`);
      }

      draggedNode.dataset.dragRenderMarker = "pending";
      const rect = target.getBoundingClientRect();
      const clientY = placement === "before" ? rect.top + 2 : rect.bottom - 2;
      const dataTransfer = new DataTransfer();
      source.dispatchEvent(new DragEvent("dragstart", { bubbles: true, dataTransfer }));
      target.dispatchEvent(new DragEvent("dragover", { bubbles: true, cancelable: true, clientY, dataTransfer }));
      target.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, clientY, dataTransfer }));
      source.dispatchEvent(new DragEvent("dragend", { bubbles: true, dataTransfer }));
    },
    { draggedTitle, targetTitle, placement }
  );
  await page.waitForFunction(() => !document.querySelector("[data-drag-render-marker]"));
}

async function waitForTaskOrder(page, date, orderedTitles) {
  await waitForApiCondition(
    page,
    `task order ${orderedTitles.join(" -> ")}`,
    () => fetchApiJson(page, `/api/day/${date}`),
    (day) => {
      const topLevelTitles = day.tasks.filter((item) => !item.parentId).map((item) => item.title);
      const positions = orderedTitles.map((title) => topLevelTitles.indexOf(title));
      return positions.every((position) => position >= 0) &&
        positions.every((position, index) => index === 0 || position > positions[index - 1]);
    }
  );
}

async function waitForDayWellness(page, date) {
  await waitForApiCondition(
    page,
    "day wellness fields",
    () => fetchApiJson(page, `/api/day/${date}`),
    (day) =>
      day.habits.alcohol === "yes" &&
        day.habits.nicotine === "no" &&
        day.habits.gym === "yes" &&
        day.habits.workoutMinutes === "47" &&
        day.habits.sexCount === "2" &&
        day.habits.waterMl === "1850" &&
        day.habits.nutritionNote === "Белок ок, без мусора" &&
        day.metrics.oura.readinessScore === "84" &&
        day.metrics.oura.sleepScore === "91" &&
        day.metrics.oura.activityScore === "76" &&
        day.metrics.oura.activeCalories === "440" &&
        day.metrics.oura.totalSleep === "7:45" &&
        day.metrics.oura.bedtime === "00:10" &&
        day.metrics.oura.wakeTime === "08:30" &&
        day.metrics.oura.note === "steady"
  );
}

async function waitForDomWellness(page, date) {
  const expected = {
    alcohol: "yes",
    nicotine: "no",
    gym: "yes",
    workoutMinutes: "47",
    sexCount: "2",
    waterMl: "1850",
    nutritionNote: "Белок ок, без мусора",
    ouraReadiness: "84",
    ouraSleep: "91",
    ouraActivity: "76",
    ouraActiveCalories: "440",
    ouraTotalSleep: "7:45",
    ouraBedtime: "00:10",
    ouraWakeTime: "08:30",
    ouraNote: "steady"
  };
  let actual = {};
  const deadline = Date.now() + 5000;

  while (Date.now() < deadline) {
    actual = await page.evaluate(() => ({
      alcohol: document.querySelector("#habit-alcohol")?.value,
      nicotine: document.querySelector("#habit-nicotine")?.value,
      gym: document.querySelector("#habit-gym")?.value,
      workoutMinutes: document.querySelector("#workout-minutes")?.value,
      sexCount: document.querySelector("#sex-count")?.value,
      waterMl: document.querySelector("#water-ml")?.value,
      nutritionNote: document.querySelector("#nutrition-note")?.value,
      ouraReadiness: document.querySelector("#oura-readiness-score")?.value,
      ouraSleep: document.querySelector("#oura-sleep-score")?.value,
      ouraActivity: document.querySelector("#oura-activity-score")?.value,
      ouraActiveCalories: document.querySelector("#oura-active-calories")?.value,
      ouraTotalSleep: document.querySelector("#oura-total-sleep")?.value,
      ouraBedtime: document.querySelector("#oura-bedtime")?.value,
      ouraWakeTime: document.querySelector("#oura-wake-time")?.value,
      ouraNote: document.querySelector("#oura-note")?.value
    }));

    if (Object.entries(expected).every(([key, value]) => actual[key] === value)) {
      return;
    }

    await page.waitForTimeout(100);
  }

  const apiState = await page.evaluate(async (targetDate) => {
    const response = await fetch(`/api/day/${targetDate}`);
    return response.json();
  }, date);
  throw new Error(`Wellness fields did not reload from JSON. Expected ${JSON.stringify(expected)}, got DOM ${JSON.stringify(actual)} and API ${JSON.stringify(apiState)}.`);
}

async function addPeriodItem(page, kind, title, direction) {
  const viewSelector = `#view-${kind}`;
  await page.fill(`${viewSelector} [data-period-title]`, title);
  await page.selectOption(`${viewSelector} [data-period-direction]`, direction);
  const responsePromise = page.waitForResponse(
    (response) =>
      response.url().includes(`/api/period/${kind}/`) &&
      response.url().endsWith("/items") &&
      response.request().method() === "POST"
  );
  await page.evaluate(
    ({ viewSelector, kind }) => {
      const form = document.querySelector(`${viewSelector} [data-period-form="${kind}"]`);
      if (!form) throw new Error(`Unable to find ${kind} period form.`);
      form.requestSubmit();
    },
    { viewSelector, kind }
  );
  const response = await responsePromise;
  if (!response.ok()) {
    throw new Error(`Period item add failed: ${response.status()} ${await response.text()}`);
  }
  await waitForPeriodItem(page, kind, testDate, title);
  await page.waitForSelector(`${viewSelector} [data-period-item]:has-text("${title}")`);
}

async function editPeriodItemTitle(page, kind, fromTitle, toTitle) {
  const viewSelector = `#view-${kind}`;
  await page.evaluate(
    ({ viewSelector, fromTitle }) => {
      const item = [...document.querySelectorAll(`${viewSelector} [data-period-item]`)].find((node) =>
        node.textContent.includes(fromTitle)
      );
      const target = item?.querySelector("[data-period-title-text]");
      if (!target) throw new Error(`Unable to edit period item "${fromTitle}".`);
      target.click();
    },
    { viewSelector, fromTitle }
  );

  await page.fill(`${viewSelector} [data-period-title-input]`, toTitle);
  await page.press(`${viewSelector} [data-period-title-input]`, "Enter");
  await page.waitForSelector(`${viewSelector} [data-period-item]:has-text("${toTitle}")`);
}

async function deletePeriodItem(page, kind, title) {
  const viewSelector = `#view-${kind}`;
  await page.evaluate(
    ({ viewSelector, title }) => {
      const item = [...document.querySelectorAll(`${viewSelector} [data-period-item]`)].find((node) =>
        node.textContent.includes(title)
      );
      const target = item?.querySelector("[data-period-delete]");
      if (!target) throw new Error(`Unable to delete period item "${title}".`);
      target.click();
    },
    { viewSelector, title }
  );
}

async function dragPeriodItemNearTarget(page, kind, draggedTitle, targetTitle, placement) {
  const viewSelector = `#view-${kind}`;
  await page.evaluate(
    ({ viewSelector, draggedTitle, targetTitle, placement }) => {
      const items = [...document.querySelectorAll(`${viewSelector} [data-period-item]`)];
      const dragged = items.find((node) => node.textContent.includes(draggedTitle));
      const target = items.find((node) => node.textContent.includes(targetTitle));
      if (!dragged || !target) {
        throw new Error(`Unable to drag period item "${draggedTitle}" ${placement} "${targetTitle}".`);
      }

      dragged.dataset.dragRenderMarker = "pending";
      const rect = target.getBoundingClientRect();
      const clientY = placement === "before" ? rect.top + 2 : rect.bottom - 2;
      const dataTransfer = new DataTransfer();
      dragged.dispatchEvent(new DragEvent("dragstart", { bubbles: true, dataTransfer }));
      target.dispatchEvent(new DragEvent("dragover", { bubbles: true, cancelable: true, clientY, dataTransfer }));
      target.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, clientY, dataTransfer }));
      dragged.dispatchEvent(new DragEvent("dragend", { bubbles: true, dataTransfer }));
    },
    { viewSelector, draggedTitle, targetTitle, placement }
  );
  await page.waitForFunction(() => !document.querySelector("[data-drag-render-marker]"));
}

async function waitForPeriodItem(page, kind, date, title) {
  await waitForApiCondition(
    page,
    `${kind} period item "${title}"`,
    () => fetchApiJson(page, `/api/period/${kind}/${date}`),
    (period) => period.items.some((item) => item.title === title)
  );
}

async function waitForPeriodOrder(page, kind, date, orderedTitles) {
  await waitForApiCondition(
    page,
    `${kind} period order ${orderedTitles.join(" -> ")}`,
    () => fetchApiJson(page, `/api/period/${kind}/${date}`),
    (period) => {
      const titles = period.items.map((item) => item.title);
      const positions = orderedTitles.map((title) => titles.indexOf(title));
      return positions.every((position) => position >= 0) &&
        positions.every((position, index) => index === 0 || position > positions[index - 1]);
    }
  );
}

async function waitForPeriodItemDeleted(page, kind, date, title) {
  await waitForApiCondition(
    page,
    `${kind} period item "${title}" deletion`,
    () => fetchApiJson(page, `/api/period/${kind}/${date}`),
    (period) => period.items.every((item) => item.title !== title)
  );
}
