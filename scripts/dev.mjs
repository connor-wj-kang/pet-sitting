import { spawn } from "node:child_process";
import path from "node:path";
import process from "node:process";

const MONOREPO_ROOT = path.resolve(import.meta.dirname, "..");
const NPM_CMD = process.platform === "win32" ? "npm.cmd" : "npm";
const SERVICES = [
  { name: "backend", workspace: "@pet-sitting/backend" },
  { name: "web", workspace: "@pet-sitting/web" },
  { name: "admin", workspace: "@pet-sitting/admin" },
];
const SHUTDOWN_TIMEOUT_MS = 5_000;

const forwardPrefixedStream = (stream, prefix, target) => {
  let buffer = "";

  stream.setEncoding("utf8");
  stream.on("data", (chunk) => {
    buffer += chunk;
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() ?? "";

    for (const line of lines) {
      target.write(`${prefix} ${line}\n`);
    }
  });
  stream.on("end", () => {
    if (buffer.length > 0) {
      target.write(`${prefix} ${buffer}\n`);
      buffer = "";
    }
  });
};

const children = new Map();
let forceKillTimer = null;
let shuttingDown = false;

const shutdown = (exitCode) => {
  if (shuttingDown) {
    return;
  }

  shuttingDown = true;

  if (typeof exitCode === "number" && exitCode !== 0) {
    process.exitCode = exitCode;
  }

  for (const child of children.values()) {
    if (child.exitCode === null && child.signalCode === null) {
      child.kill("SIGTERM");
    }
  }

  forceKillTimer = setTimeout(() => {
    for (const child of children.values()) {
      if (child.exitCode === null && child.signalCode === null) {
        child.kill("SIGKILL");
      }
    }
  }, SHUTDOWN_TIMEOUT_MS);
  forceKillTimer.unref();
};

const maybeClearTimer = () => {
  if (children.size === 0 && forceKillTimer !== null) {
    clearTimeout(forceKillTimer);
    forceKillTimer = null;
  }
};

process.on("SIGINT", () => {
  process.stdout.write("\n[dev] Received SIGINT, stopping services...\n");
  shutdown(0);
});

process.on("SIGTERM", () => {
  process.stdout.write("\n[dev] Received SIGTERM, stopping services...\n");
  shutdown(0);
});

for (const service of SERVICES) {
  const prefix = `[${service.name}]`;
  const child = spawn(
    NPM_CMD,
    ["run", "dev", `--workspace=${service.workspace}`],
    {
      cwd: MONOREPO_ROOT,
      env: {
        ...process.env,
        FORCE_COLOR: process.env.FORCE_COLOR ?? "1",
      },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );

  children.set(service.name, child);
  forwardPrefixedStream(child.stdout, prefix, process.stdout);
  forwardPrefixedStream(child.stderr, prefix, process.stderr);

  child.on("error", (error) => {
    process.stderr.write(
      `${prefix} Failed to start ${service.workspace}: ${error.message}\n`,
    );
    children.delete(service.name);
    maybeClearTimer();
    shutdown(1);
  });

  child.on("exit", (code, signal) => {
    children.delete(service.name);
    maybeClearTimer();

    if (!shuttingDown) {
      const reason = signal ? `signal ${signal}` : `code ${String(code ?? 1)}`;
      process.stderr.write(
        `${prefix} Exited unexpectedly (${reason}); stopping remaining services...\n`,
      );
      shutdown(code && code !== 0 ? code : 1);
    }
  });
}
