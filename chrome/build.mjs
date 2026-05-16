import * as esbuild from "esbuild";
import fs from "fs-extra";

const isProd = process.env.NODE_ENV === "production";
const outdir = "dist";

await fs.remove(outdir);
await fs.copy("public", outdir);
await fs.copy("node_modules/@wllama/wllama/esm/wasm", `${outdir}/wllama`);

await esbuild.build({
  entryPoints: ["src/background.ts", "src/job-content.ts", "src/llm.ts"],
  bundle: true,
  outdir,
  format: "iife",
  platform: "browser",
  target: "chrome120",
  sourcemap: isProd,
});

console.log("build complete");
