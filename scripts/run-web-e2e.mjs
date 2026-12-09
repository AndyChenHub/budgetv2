import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";

const PORT = Number(process.env.E2E_PORT || "8085");
const ROOT = path.resolve("test-results/web-dist");
const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".ttf": "font/ttf",
  ".woff2": "font/woff2",
  ".ico": "image/x-icon",
};

if (!fs.existsSync(path.join(ROOT, "index.html")) || process.argv.includes("--rebuild")) {
  const build = spawnSync(
    "pnpm",
    [
      "--filter",
      "@budget-app/mobile",
      "exec",
      "expo",
      "export",
      "--platform",
      "web",
      "--output-dir",
      "../../test-results/web-dist",
      "--clear",
    ],
    {
      stdio: "inherit",
      shell: process.platform === "win32",
      env: { ...process.env, EXPO_PUBLIC_DEMO_MODE: "true" },
    },
  );
  if ((build.status ?? 1) !== 0) {
    process.exit(build.status ?? 1);
  }
}

const server = http.createServer((req, res) => {
  const rawUrl = (req.url || "/").split("?")[0] ?? "/";
  const rel = rawUrl === "/" ? "index.html" : rawUrl.replace(/^\/+/, "");
  let filePath = path.resolve(ROOT, rel);
  if (
    !filePath.startsWith(ROOT) ||
    !fs.existsSync(filePath) ||
    fs.statSync(filePath).isDirectory()
  ) {
    filePath = path.join(ROOT, "index.html");
  }
  const ext = path.extname(filePath).toLowerCase();
  res.writeHead(200, {
    "Content-Type": MIME_TYPES[ext] || "application/octet-stream",
    "Cache-Control": "no-store",
  });
  fs.createReadStream(filePath).pipe(res);
});

server.listen(PORT, "127.0.0.1", () => {
  const passThrough = process.argv.slice(2).filter((a) => a !== "--rebuild");
  const child = spawn("pnpm", ["exec", "playwright", "test", ...passThrough], {
    stdio: "inherit",
    shell: process.platform === "win32",
    env: { ...process.env, BASE_URL: `http://127.0.0.1:${PORT}` },
  });
  child.on("close", (code) => {
    server.close(() => process.exit(code ?? 1));
  });
  child.on("error", () => {
    server.close(() => process.exit(1));
  });
});
