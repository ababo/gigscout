import { createHash } from "node:crypto";
import { createServer } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

import fs from "fs-extra";

const PORT = Number(process.env.PORT ?? 3001);

const packageRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);

/** Maps a requested config path to the file that backs it during development. */
function resolveFile(relPath) {
  if (relPath.startsWith("schemas/")) {
    return path.join(packageRoot, "generated", relPath);
  }
  if (relPath === "layout.json") {
    return path.join(packageRoot, "src", relPath);
  }
  return null;
}

function setCorsHeaders(res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "If-None-Match");
  res.setHeader("Access-Control-Expose-Headers", "ETag");
}

const server = createServer(async (req, res) => {
  setCorsHeaders(res);

  if (req.method === "OPTIONS") {
    res.writeHead(204);
    res.end();
    return;
  }

  if (req.method !== "GET") {
    res.writeHead(405);
    res.end();
    return;
  }

  const relPath = decodeURIComponent(new URL(req.url, "http://localhost").pathname).replace(/^\/+/, "");
  const filePath = resolveFile(relPath);

  if (filePath === null || !(await fs.pathExists(filePath))) {
    res.writeHead(404);
    res.end("not found");
    return;
  }

  const body = await fs.readFile(filePath);
  const etag = `"${createHash("sha1").update(body).digest("hex")}"`;

  if (req.headers["if-none-match"] === etag) {
    res.writeHead(304, { ETag: etag });
    res.end();
    console.log(`304 ${relPath}`);
    return;
  }

  res.writeHead(200, {
    "Content-Type": "application/json",
    ETag: etag,
    "Cache-Control": "no-cache",
  });
  res.end(body);
  console.log(`200 ${relPath}`);
});

server.listen(PORT, () => {
  console.log(`serving config files on http://localhost:${PORT}`);
});
