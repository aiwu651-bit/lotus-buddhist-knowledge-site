import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const root = path.resolve(__dirname, "..");
const siteDir = path.join(root, "site");

loadEnv(path.join(root, ".env"));

const HOST = process.env.HOST || "0.0.0.0";
const PORT = Number(process.env.AGENT_PORT || process.env.PORT || 8765);
const SITE_ACCESS_USERS = parseAccessUsers(process.env.SITE_ACCESS_USERS || process.env.ASK_ACCESS_USERS || "");
const AUTH_REQUIRED = SITE_ACCESS_USERS.length > 0;
const PUBLIC_BASE_URL = process.env.PUBLIC_BASE_URL || "";

const assetStats = countAssets();

const server = http.createServer((req, res) => {
  try {
    const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);

    if (url.pathname === "/api/health") {
      sendJson(res, 200, {
        ok: true,
        service: "lotus-buddhist-knowledge-site",
        configured: true,
        authRequired: AUTH_REQUIRED,
        accessMode: AUTH_REQUIRED ? "users" : "public",
        publicBaseUrl: PUBLIC_BASE_URL,
        pages: {
          index: fileExists("index.html"),
          historyGallery: fileExists("history-gallery.html")
        },
        assets: assetStats,
        node: process.version
      });
      return;
    }

    if (AUTH_REQUIRED && !checkBasicAuth(req)) {
      res.writeHead(401, {
        "Content-Type": "text/plain; charset=utf-8",
        "WWW-Authenticate": 'Basic realm="Lotus Buddhist Knowledge Site"'
      });
      res.end("需要访问授权。");
      return;
    }

    if (req.method !== "GET" && req.method !== "HEAD") {
      sendText(res, 405, "Method Not Allowed");
      return;
    }

    serveStatic(req, res, url.pathname);
  } catch (error) {
    sendJson(res, 500, {
      ok: false,
      error: error instanceof Error ? error.message : String(error)
    });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`莲境图谱公网服务：http://${HOST === "0.0.0.0" ? "localhost" : HOST}:${PORT}`);
  console.log(`站点目录：${siteDir}`);
  console.log(`访问控制：${AUTH_REQUIRED ? "已启用 SITE_ACCESS_USERS" : "公开访问"}`);
});

function loadEnv(envPath) {
  if (!fs.existsSync(envPath)) return;
  const lines = fs.readFileSync(envPath, "utf8").split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const equalIndex = trimmed.indexOf("=");
    if (equalIndex === -1) continue;
    const key = trimmed.slice(0, equalIndex).trim();
    let value = trimmed.slice(equalIndex + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (!process.env[key]) process.env[key] = value;
  }
}

function parseAccessUsers(value) {
  return String(value || "")
    .split(/[\n,;]+/)
    .map((item) => item.trim())
    .filter(Boolean)
    .map((item) => {
      const separator = item.includes(":") ? ":" : "=";
      const [user, code] = item.split(separator);
      return { user: String(user || "").trim(), code: String(code || "").trim() };
    })
    .filter((item) => item.user && item.code);
}

function checkBasicAuth(req) {
  const header = req.headers.authorization || "";
  if (!header.startsWith("Basic ")) return false;
  const decoded = Buffer.from(header.slice("Basic ".length), "base64").toString("utf8");
  const separator = decoded.indexOf(":");
  if (separator === -1) return false;
  const user = decoded.slice(0, separator);
  const code = decoded.slice(separator + 1);
  return SITE_ACCESS_USERS.some((item) => item.user === user && item.code === code);
}

function fileExists(relativePath) {
  return fs.existsSync(path.join(siteDir, relativePath));
}

function countAssets() {
  const posterDir = path.join(siteDir, "assets", "posters");
  const storyDir = path.join(siteDir, "assets", "story-images");
  return {
    posters: fs.existsSync(posterDir) ? fs.readdirSync(posterDir).filter((name) => name.endsWith(".jpg")).length : 0,
    storyImages: fs.existsSync(storyDir) ? fs.readdirSync(storyDir).filter((name) => name.endsWith(".png")).length : 0
  };
}

function serveStatic(req, res, urlPathname) {
  const pathname = decodeURIComponent(urlPathname);
  const relativePath = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
  const candidate = path.resolve(siteDir, relativePath);

  if (!candidate.startsWith(`${siteDir}${path.sep}`) && candidate !== siteDir) {
    sendText(res, 403, "Forbidden");
    return;
  }

  let filePath = candidate;
  if (fs.existsSync(filePath) && fs.statSync(filePath).isDirectory()) {
    filePath = path.join(filePath, "index.html");
  }

  if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
    sendText(res, 404, "Not Found");
    return;
  }

  const ext = path.extname(filePath).toLowerCase();
  const contentType = contentTypeFor(ext);
  const immutable = /\.(?:png|jpe?g|webp|gif|svg|ico|woff2?)$/i.test(filePath);
  const headers = {
    "Content-Type": contentType,
    "Cache-Control": immutable ? "public, max-age=31536000, immutable" : "public, max-age=120"
  };

  res.writeHead(200, headers);
  if (req.method === "HEAD") {
    res.end();
    return;
  }
  fs.createReadStream(filePath).pipe(res);
}

function contentTypeFor(ext) {
  const types = {
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
    ".svg": "image/svg+xml",
    ".ico": "image/x-icon"
  };
  return types[ext] || "application/octet-stream";
}

function sendJson(res, status, payload) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store"
  });
  res.end(`${JSON.stringify(payload, null, 2)}\n`);
}

function sendText(res, status, text) {
  res.writeHead(status, { "Content-Type": "text/plain; charset=utf-8" });
  res.end(text);
}
