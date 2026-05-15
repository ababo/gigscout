import * as esbuild from "esbuild";
import fs from "fs-extra";

const isProd = process.env.NODE_ENV === "production";
const outdir = "dist";

await fs.remove(outdir);
await fs.copy("public", outdir);

await esbuild.build({
  entryPoints: ["src/background.ts", "src/job-content.ts"],
  bundle: true,
  outdir,
  format: "iife",
  platform: "browser",
  target: "chrome120",
  sourcemap: isProd,
});

console.log("build complete");
