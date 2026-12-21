import { spawn, spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const apiRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const databaseUrl = process.env.DATABASE_URL?.trim();

if (databaseUrl) {
  const migrate = spawnSync("npx", ["prisma", "migrate", "deploy"], {
    cwd: apiRoot,
    env: process.env,
    stdio: "inherit",
  });
  if (migrate.status !== 0) {
    console.warn("[db] prisma migrate deploy failed — falling back to prisma db push");
    const push = spawnSync("npx", ["prisma", "db", "push"], {
      cwd: apiRoot,
      env: process.env,
      stdio: "inherit",
    });
    if (push.status !== 0) {
      process.exit(push.status ?? 1);
    }
  }
} else {
  console.warn("[db] DATABASE_URL is not set — API will start with in-memory persistence");
}

const child = spawn(process.execPath, ["dist/index.js"], {
  cwd: apiRoot,
  env: process.env,
  stdio: "inherit",
});

const shutdown = (signal) => {
  if (!child.killed) child.kill(signal);
};
process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));

child.on("exit", (code, signal) => {
  if (signal) process.kill(process.pid, signal);
  process.exit(code ?? 1);
});
