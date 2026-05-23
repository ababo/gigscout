import * as esbuild from "esbuild";
import fs from "fs-extra";
import path from "path";

const isProd = process.env.NODE_ENV === "production";
const outdir = "dist";

const rawImportPlugin = {
  name: "raw-import",
  setup(build) {
    build.onResolve({ filter: /\?raw$/ }, (args) => ({
      path: path.resolve(args.resolveDir, args.path.replace(/\?raw$/, "")),
      namespace: "raw-import",
    }));

    build.onLoad({ filter: /.*/, namespace: "raw-import" }, async (args) => ({
      contents: `export default ${JSON.stringify(await fs.readFile(args.path, "utf8"))};`,
      loader: "js",
    }));
  },
};

await fs.remove(outdir);
await fs.copy("public", outdir);
await fs.copy("node_modules/@wllama/wllama/esm/wasm", `${outdir}/wllama`);

await esbuild.build({
  entryPoints: ["src/background.ts", "src/content.ts", "src/llm.ts"],
  bundle: true,
  outdir,
  format: "iife",
  platform: "browser",
  target: "chrome120",
  sourcemap: isProd,
  plugins: [rawImportPlugin],
});

console.log("build complete");
