import * as esbuild from "esbuild";
import fs from "fs-extra";
import path from "path";
import { fileURLToPath } from "url";

const root = path.dirname(fileURLToPath(import.meta.url));
const isProd = process.env.NODE_ENV === "production";
const outdir = path.join(root, "dist");

const buildDefaults = isProd
  ? {
      backendUrl: "wss://gigscout.pro/api/ws",
      configBaseUrl: "https://gigscout.pro/registry",
    }
  : {
      backendUrl: "ws://127.0.0.1:3000/ws",
      configBaseUrl: "http://127.0.0.1:3001",
    };

function mergeManifest() {
  const base = JSON.parse(
    fs.readFileSync(path.join(root, "manifest.base.json"), "utf8"),
  );
  const overlay = JSON.parse(
    fs.readFileSync(
      path.join(root, isProd ? "manifest.prod.json" : "manifest.dev.json"),
      "utf8",
    ),
  );
  return { ...base, ...overlay };
}

await fs.remove(outdir);
await fs.copy(path.join(root, "public"), outdir);
await fs.writeJson(path.join(outdir, "manifest.json"), mergeManifest(), {
  spaces: 2,
});

await esbuild.build({
  entryPoints: ["src/background.ts", "src/content.ts"],
  bundle: true,
  outdir,
  format: "iife",
  platform: "browser",
  target: "chrome120",
  sourcemap: isProd,
  define: {
    __DEFAULT_BACKEND_URL__: JSON.stringify(buildDefaults.backendUrl),
    __DEFAULT_CONFIG_BASE_URL__: JSON.stringify(buildDefaults.configBaseUrl),
  },
});

console.log(
  `build complete (${isProd ? "production" : "development"}): backend=${buildDefaults.backendUrl} config=${buildDefaults.configBaseUrl}`,
);
