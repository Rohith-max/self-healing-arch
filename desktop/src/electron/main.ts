import { app, BrowserWindow, dialog, ipcMain, safeStorage, shell } from "electron";
import { spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { promises as fs } from "node:fs";
import path from "node:path";

const currentDirectory = __dirname;
const projectRoot = app.isPackaged
  ? path.join(process.resourcesPath, "backend")
  : path.resolve(currentDirectory, "../../..");
const sessionToken = randomBytes(32).toString("hex");
let apiProcess: ChildProcess | null = null;
let apiPort: number | null = null;
let settingsPath = "";
let apiKeyPath = "";
let apiKey = "";
let isQuitting = false;

function pythonEnvironmentDirectory(): string {
  if (process.platform === "win32") {
    return path.resolve(
      app.getPath("appData"),
      "..",
      "Local",
      "k8s-cpu-healing-desktop",
      "python-env",
    );
  }
  return path.join(app.getPath("userData"), "python-env");
}

function pythonExecutable(): string {
  const override = process.env.K8S_HEALING_PYTHON;
  if (override) return override;
  if (app.isPackaged) {
    const managedPython =
      process.platform === "win32"
        ? path.join(pythonEnvironmentDirectory(), "Scripts", "python.exe")
        : path.join(pythonEnvironmentDirectory(), "bin", "python");
    if (existsSync(managedPython)) return managedPython;
  }
  const localPython =
    process.platform === "win32"
      ? path.join(projectRoot, ".venv", "Scripts", "python.exe")
      : path.join(projectRoot, ".venv", "bin", "python");
  return existsSync(localPython)
    ? localPython
    : process.platform === "win32"
      ? "python"
      : "python3";
}

function runSetupCommand(
  executable: string,
  args: string[],
  cwd: string,
  timeoutMs: number,
  operation: string,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(executable, args, {
      cwd,
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });
    let output = "";
    let settled = false;
    let timeout: NodeJS.Timeout;
    const appendOutput = (chunk: Buffer) => {
      output = (output + chunk.toString("utf8")).slice(-8000);
    };
    const finish = (error?: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      if (error) reject(error);
      else resolve();
    };
    const fail = (error: Error) => finish(error);
    timeout = setTimeout(() => {
      child.kill();
      fail(new Error(`${operation} timed out.\n${output.trim()}`));
    }, timeoutMs);

    child.stdout?.on("data", appendOutput);
    child.stderr?.on("data", appendOutput);
    child.on("error", (error) => {
      fail(new Error(`${operation} could not run: ${error.message}`));
    });
    child.on("exit", (code) => {
      if (code === 0) {
        finish();
      } else {
        fail(
          new Error(
            `${operation} exited with code ${code ?? "unknown"}.\n${output.trim()}`,
          ),
        );
      }
    });
  });
}

async function installPythonDependencies(basePython: string): Promise<void> {
  const environmentDirectory = pythonEnvironmentDirectory();
  const environmentPython =
    process.platform === "win32"
      ? path.join(environmentDirectory, "Scripts", "python.exe")
      : path.join(environmentDirectory, "bin", "python");
  await fs.rm(environmentDirectory, { recursive: true, force: true });
  if (process.platform === "win32") {
    try {
      await fs.rm(
        path.join(app.getPath("userData"), "python-env"),
        { recursive: true, force: true },
      );
    } catch (error) {
      console.warn("Could not remove the previous Python environment:", error);
    }
  }
  await runSetupCommand(
    basePython,
    ["-m", "venv", environmentDirectory],
    app.getPath("userData"),
    120_000,
    "Creating a private Python environment",
  );
  await runSetupCommand(
    environmentPython,
    [
      "-m",
      "pip",
      "install",
      "--disable-pip-version-check",
      "-r",
      path.join(projectRoot, "requirements.txt"),
    ],
    projectRoot,
    300_000,
    "Installing dashboard Python dependencies",
  );
}

async function loadStoredApiKey(): Promise<string> {
  const environmentKey = process.env.GROQ_API_KEY?.trim();
  if (environmentKey) return environmentKey;
  if (!safeStorage.isEncryptionAvailable()) return "";
  try {
    const encrypted = await fs.readFile(apiKeyPath);
    return safeStorage.decryptString(encrypted);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return "";
    throw new Error("The encrypted API key could not be read from secure storage.");
  }
}

function startBackend(): Promise<number> {
  return new Promise((resolve, reject) => {
    const python = pythonExecutable();
    const requirementsPath = path.join(projectRoot, "requirements.txt");
    const pythonOutputLimit = 8000;
    const environment: NodeJS.ProcessEnv = {
      ...process.env,
      DASHBOARD_API_TOKEN: sessionToken,
      DASHBOARD_API_PORT: "0",
      K8S_HEALING_SETTINGS_PATH: settingsPath,
      PYTHONUNBUFFERED: "1",
    };
    if (apiKey) environment.GROQ_API_KEY = apiKey;
    const child = spawn(python, ["-u", "dashboard_api.py"], {
      cwd: projectRoot,
      env: environment,
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });
    apiProcess = child;
    if (!child.stdout || !child.stderr) {
      child.kill();
      reject(new Error("Could not capture local dashboard service output."));
      return;
    }
    let stdoutBuffer = "";
    let startupOutput = "";
    let settled = false;
    const appendStartupOutput = (chunk: Buffer) => {
      startupOutput = (startupOutput + chunk.toString("utf8")).slice(
        -pythonOutputLimit,
      );
    };
    const startupError = (reason: string) =>
      new Error(
        [
          reason,
          startupOutput.trim() ? `Python output:\n${startupOutput.trim()}` : "",
          `Install the backend dependencies for this Python interpreter with:\n"${python}" -m pip install -r "${requirementsPath}"`,
          "If you use a virtual environment, set K8S_HEALING_PYTHON to its Python executable before launching the dashboard.",
        ]
          .filter(Boolean)
          .join("\n\n"),
      );
    const timeout = setTimeout(() => {
      if (!settled) {
        settled = true;
        child.kill();
        reject(
          startupError(
            "The local Python dashboard service did not start within 20 seconds.",
          ),
        );
      }
    }, 20_000);

    child.stdout.on("data", (chunk: Buffer) => {
      appendStartupOutput(chunk);
      stdoutBuffer += chunk.toString("utf8");
      const lines = stdoutBuffer.split(/\r?\n/);
      stdoutBuffer = lines.pop() ?? "";
      for (const line of lines) {
        const match = /^DASHBOARD_API_READY=(\d+)$/.exec(line.trim());
        if (match && !settled) {
          settled = true;
          clearTimeout(timeout);
          resolve(Number(match[1]));
        }
      }
    });
    child.stderr.on("data", (chunk: Buffer) => {
      appendStartupOutput(chunk);
      console.error(`[dashboard-api] ${chunk.toString("utf8").trimEnd()}`);
    });
    child.on("error", (error) => {
      if (!settled) {
        settled = true;
        clearTimeout(timeout);
        reject(
          startupError(`Unable to launch Python (${python}): ${error.message}`),
        );
      }
    });
    child.on("exit", (code) => {
      if (!settled) {
        settled = true;
        clearTimeout(timeout);
        reject(
          startupError(
            `The local Python dashboard service exited before starting (code ${code ?? "unknown"}).`,
          ),
        );
      }
    });
  });
}

function apiUrl(): string {
  if (apiPort === null) throw new Error("Dashboard API is not ready.");
  return `http://127.0.0.1:${apiPort}`;
}

async function updateBackendApiKey(value: string): Promise<void> {
  const response = await fetch(`${apiUrl()}/api/credentials`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Dashboard-Token": sessionToken,
    },
    body: JSON.stringify({ apiKey: value }),
  });
  const body = (await response.json()) as { error?: string };
  if (!response.ok) {
    throw new Error(body.error ?? "Unable to update the dashboard API key.");
  }
}

async function persistApiKey(value: string): Promise<boolean> {
  if (!value) {
    await fs.rm(apiKeyPath, { force: true });
    apiKey = "";
    await updateBackendApiKey("");
    return true;
  }
  apiKey = value;
  if (!safeStorage.isEncryptionAvailable()) {
    await updateBackendApiKey(value);
    return false;
  }
  const encrypted = safeStorage.encryptString(value);
  const temporary = `${apiKeyPath}.${process.pid}.tmp`;
  await fs.writeFile(temporary, encrypted, { mode: 0o600 });
  await fs.rename(temporary, apiKeyPath);
  await updateBackendApiKey(value);
  return true;
}

function configureContentSecurityPolicy(window: BrowserWindow): void {
  const development = Boolean(process.env.VITE_DEV_SERVER_URL);
  const policy = [
    "default-src 'self'",
    `script-src 'self'${development ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    "font-src 'self' data:",
    "connect-src 'self' http://127.0.0.1:* http://localhost:5173 ws://127.0.0.1:5173",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ].join("; ");
  window.webContents.session.webRequest.onHeadersReceived((details, callback) => {
    callback({
      responseHeaders: {
        ...details.responseHeaders,
        "Content-Security-Policy": [policy],
      },
    });
  });
}

function createWindow(): BrowserWindow {
  const window = new BrowserWindow({
    width: 1440,
    height: 940,
    minWidth: 1050,
    minHeight: 700,
    backgroundColor: "#0b1018",
    title: "KubePilot — Healing Dashboard",
    show: false,
    webPreferences: {
      preload: path.join(currentDirectory, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
    },
  });

  configureContentSecurityPolicy(window);
  window.webContents.setWindowOpenHandler(({ url }) => {
    void openAllowedExternal(url);
    return { action: "deny" };
  });
  window.webContents.on("will-navigate", (event, destination) => {
    const devUrl = process.env.VITE_DEV_SERVER_URL;
    if (devUrl && destination.startsWith(devUrl)) return;
    if (!app.isPackaged && destination.startsWith("file://")) return;
    event.preventDefault();
  });

  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) {
    void window.loadURL(devUrl);
    if (process.env.NODE_ENV === "development") {
      window.webContents.openDevTools({ mode: "detach" });
    }
  } else {
    void window.loadFile(path.resolve(currentDirectory, "../../dist/index.html"));
  }
  window.once("ready-to-show", () => window.show());
  return window;
}

async function openAllowedExternal(value: unknown): Promise<void> {
  if (typeof value !== "string") throw new Error("External URL must be a string.");
  const url = new URL(value);
  const loopback =
    url.hostname === "localhost" ||
    url.hostname === "127.0.0.1" ||
    url.hostname === "::1";
  if (url.protocol !== "https:" && !(url.protocol === "http:" && loopback)) {
    throw new Error("Only HTTPS and local HTTP links may be opened.");
  }
  await shell.openExternal(url.toString());
}

async function stopBackend(): Promise<void> {
  if (apiProcess && apiPort !== null) {
    try {
      const status = await fetch(`${apiUrl()}/api/agent`, {
        headers: { "X-Dashboard-Token": sessionToken },
        signal: AbortSignal.timeout(1500),
      });
      if (status.ok) {
        const agent = (await status.json()) as { running: boolean };
        if (agent.running) {
          await fetch(`${apiUrl()}/api/agent`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "X-Dashboard-Token": sessionToken,
            },
            body: JSON.stringify({ action: "stop" }),
            signal: AbortSignal.timeout(7000),
          });
        }
      }
    } catch (error) {
      console.warn("Could not stop the AI agent cleanly:", error);
    }
  }
  apiProcess?.kill();
  apiProcess = null;
}

ipcMain.handle("desktop:get-runtime-info", () => ({
  apiUrl: apiUrl(),
  token: sessionToken,
  apiKeyConfigured: Boolean(apiKey),
  secureStorageAvailable: safeStorage.isEncryptionAvailable(),
}));
ipcMain.handle("desktop:save-api-key", async (_event, value: unknown) => {
  if (typeof value !== "string" || value.length > 4096) {
    throw new Error("API key must be a string no longer than 4096 characters.");
  }
  const persisted = await persistApiKey(value.trim());
  return { persisted, apiKeyConfigured: Boolean(value.trim()) };
});
ipcMain.handle("desktop:open-external", (_event, value: unknown) =>
  openAllowedExternal(value),
);

app.whenReady().then(async () => {
  try {
    await fs.mkdir(app.getPath("userData"), { recursive: true });
    settingsPath = path.join(app.getPath("userData"), "settings.json");
    apiKeyPath = path.join(app.getPath("userData"), "api-key.bin");
    apiKey = await loadStoredApiKey();
    apiPort = await startBackend();
    createWindow();
  } catch (error) {
    let startupError = error;
    const errorMessage =
      error instanceof Error ? error.message : String(error);
    const missingModule =
      /ModuleNotFoundError: No module named ['"]([^'"]+)['"]/.exec(
        errorMessage,
      )?.[1];
    if (
      app.isPackaged &&
      missingModule &&
      !process.env.K8S_HEALING_PYTHON
    ) {
      const choice = await dialog.showMessageBox({
        type: "warning",
        title: "Python dependencies are missing",
        message: `The dashboard Python runtime is missing '${missingModule}'.`,
        detail:
          "Install the backend dependencies into a private environment for this app? This downloads packages listed in requirements.txt and may take a few minutes.",
        buttons: ["Install dependencies", "Cancel"],
        defaultId: 0,
        cancelId: 1,
      });
      if (choice.response === 0) {
        try {
          await installPythonDependencies(
            process.platform === "win32" ? "python" : "python3",
          );
          apiPort = await startBackend();
          createWindow();
          return;
        } catch (setupError) {
          const setupMessage =
            setupError instanceof Error
              ? setupError.message
              : String(setupError);
          const setupPython =
            process.platform === "win32" ? "python" : "python3";
          startupError = new Error(
            `${setupMessage}\n\nManual installation command:\n"${setupPython}" -m pip install -r "${path.join(projectRoot, "requirements.txt")}"`,
          );
        }
      }
    }
    const message =
      startupError instanceof Error
        ? startupError.message
        : String(startupError);
    await dialog.showMessageBox({
      type: "error",
      title: "Dashboard could not start",
      message: "The local dashboard service could not start.",
      detail: message,
    });
    app.quit();
  }
});

app.on("before-quit", (event) => {
  if (isQuitting) return;
  event.preventDefault();
  isQuitting = true;
  void stopBackend().finally(() => app.quit());
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
