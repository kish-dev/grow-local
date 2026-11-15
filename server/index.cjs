const path = require("node:path");
const express = require("express");
const { todayIso } = require("./dates.cjs");
const { createStore } = require("./store.cjs");

function createApp(options = {}) {
  const repoRoot = options.repoRoot || path.join(__dirname, "..", ".local");
  const rendererRoot = options.rendererRoot || path.join(__dirname, "..", "renderer");
  const store = createStore(repoRoot);
  const app = express();

  app.use(express.json({ limit: "1mb" }));

  app.get("/api/meta", async (_request, response, next) => {
    try {
      response.json({
        today: todayIso(),
        repoRoot,
        directions: store.directions,
        habits: store.habits
      });
    } catch (error) {
      next(error);
    }
  });

  app.get("/api/day/:date", async (request, response, next) => {
    try {
      response.json(await store.loadDay(request.params.date));
    } catch (error) {
      next(error);
    }
  });

  app.patch("/api/day/:date", async (request, response, next) => {
    try {
      response.json(await store.saveDay(request.params.date, request.body || {}));
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/day/:date/tasks", async (request, response, next) => {
    try {
      response.status(201).json(await store.addTask(request.params.date, request.body || {}));
    } catch (error) {
      next(error);
    }
  });

  app.patch("/api/day/:date/tasks/:taskId", async (request, response, next) => {
    try {
      response.json(
        await store.updateTask(request.params.date, request.params.taskId, request.body || {})
      );
    } catch (error) {
      next(error);
    }
  });

  app.delete("/api/day/:date/tasks/:taskId", async (request, response, next) => {
    try {
      response.json(await store.deleteTask(request.params.date, request.params.taskId));
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/day/:date/tasks/reorder", async (request, response, next) => {
    try {
      response.json(await store.reorderTasks(request.params.date, request.body.placements || []));
    } catch (error) {
      next(error);
    }
  });

  app.get("/api/week/:date", async (request, response, next) => {
    try {
      response.json(await store.loadWeek(request.params.date));
    } catch (error) {
      next(error);
    }
  });

  app.get("/api/period/:kind/:date", async (request, response, next) => {
    try {
      response.json(await store.loadPeriod(request.params.kind, request.params.date));
    } catch (error) {
      next(error);
    }
  });

  app.get("/api/gamification/week/:date", async (request, response, next) => {
    try {
      response.json(await store.loadWeekGamification(request.params.date));
    } catch (error) {
      next(error);
    }
  });

  app.patch("/api/gamification/week/:date", async (request, response, next) => {
    try {
      response.json(await store.saveWeekGamification(request.params.date, request.body || {}));
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/gamification/week/:date/achievements", async (request, response, next) => {
    try {
      response
        .status(201)
        .json(await store.addWeekAchievement(request.params.date, request.body || {}));
    } catch (error) {
      next(error);
    }
  });

  app.delete(
    "/api/gamification/week/:date/achievements/:achievementId",
    async (request, response, next) => {
      try {
        response.json(
          await store.deleteWeekAchievement(request.params.date, request.params.achievementId)
        );
      } catch (error) {
        next(error);
      }
    }
  );

  app.post("/api/gamification/week/:date/close", async (request, response, next) => {
    try {
      response.json(await store.closeWeekGamification(request.params.date));
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/period/:kind/:date/items", async (request, response, next) => {
    try {
      response
        .status(201)
        .json(await store.addPeriodItem(request.params.kind, request.params.date, request.body || {}));
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/period/:kind/:date/items/reorder", async (request, response, next) => {
    try {
      response.json(
        await store.reorderPeriodItems(
          request.params.kind,
          request.params.date,
          request.body.placements || []
        )
      );
    } catch (error) {
      next(error);
    }
  });

  app.patch("/api/period/:kind/:date/items/:itemId", async (request, response, next) => {
    try {
      response.json(
        await store.updatePeriodItem(
          request.params.kind,
          request.params.date,
          request.params.itemId,
          request.body || {}
        )
      );
    } catch (error) {
      next(error);
    }
  });

  app.delete("/api/period/:kind/:date/items/:itemId", async (request, response, next) => {
    try {
      response.json(
        await store.deletePeriodItem(
          request.params.kind,
          request.params.date,
          request.params.itemId
        )
      );
    } catch (error) {
      next(error);
    }
  });

  app.get("/api/progress/:kind/:date", async (request, response, next) => {
    try {
      response.json(await store.loadProgressProfile(request.params.kind, request.params.date));
    } catch (error) {
      next(error);
    }
  });

  app.get("/api/progress/:kind/:date/history", async (request, response, next) => {
    try {
      response.json(
        await store.loadProgressHistory(
          request.params.kind,
          request.params.date,
          request.query.limit
        )
      );
    } catch (error) {
      next(error);
    }
  });

  app.use(express.static(rendererRoot));
  app.get("*", (_request, response) => {
    response.sendFile(path.join(rendererRoot, "index.html"));
  });

  app.use((error, _request, response, _next) => {
    response.status(400).json({
      error: error.message,
      stderr: error.stderr || "",
      stdout: error.stdout || ""
    });
  });

  return app;
}

async function startServer(options = {}) {
  const app = createApp(options);
  const server = await new Promise((resolve, reject) => {
    const listener = app
      .listen(options.port || 0, "127.0.0.1", () => resolve(listener))
      .on("error", reject);
  });

  const { port } = server.address();
  return {
    app,
    server,
    port,
    repoRoot: options.repoRoot || path.join(__dirname, "..", ".local"),
    url: `http://127.0.0.1:${port}`
  };
}

if (require.main === module) {
  startServer({ port: Number(process.env.PORT || 3030) })
    .then((handle) => {
      console.log(`GROW local server: ${handle.url}`);
    })
    .catch((error) => {
      console.error(error);
      process.exit(1);
    });
}

module.exports = {
  createApp,
  startServer
};
