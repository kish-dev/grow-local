const path = require("node:path");
const { app, BrowserWindow, Menu, dialog, shell } = require("electron");
const { startServer } = require("../server/index.cjs");

let serverHandle;
let mainWindow;

async function createWindow() {
  const repoRoot = path.join(app.getPath("appData"), "GROW Local");
  const rendererRoot = path.join(__dirname, "..", "renderer");

  serverHandle = await startServer({ repoRoot, rendererRoot });

  mainWindow = new BrowserWindow({
    width: 1280,
    height: 860,
    minWidth: 1040,
    minHeight: 720,
    title: "GROW",
    backgroundColor: "#f5f4ef",
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });

  if (process.platform === "win32") {
    mainWindow.setMenu(Menu.buildFromTemplate([
      {
        label: "GROW",
        submenu: [
          {
            label: "Открыть в браузере",
            click: () => shell.openExternal(serverHandle.url).catch((error) => {
              dialog.showErrorBox("Не удалось открыть браузер", error.message);
            })
          },
          { role: "quit", label: "Выход" }
        ]
      }
    ]));
  }

  await mainWindow.loadURL(serverHandle.url);
}

app.whenReady().then(createWindow).catch((error) => {
  dialog.showErrorBox("GROW launch failed", error.stack || error.message);
  app.quit();
});

app.on("window-all-closed", async () => {
  if (serverHandle?.server) {
    await new Promise((resolve) => serverHandle.server.close(resolve));
  }

  if (process.platform !== "darwin") {
    app.quit();
  }
});

app.on("activate", () => {
  if (BrowserWindow.getAllWindows().length === 0) {
    createWindow().catch((error) => {
      dialog.showErrorBox("GROW launch failed", error.stack || error.message);
      app.quit();
    });
  }
});
