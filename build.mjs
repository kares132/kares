// Client bundle for the standalone (Railway) build of Karès.
//
// Two steps, both with tools already in package.json:
//  1. Tailwind CSS v4 compiles theme.css (and its tailwindcss-safe-area
//     import) into a plain stylesheet the server can serve.
//  2. Bun bundles the React app (TSX, the .webp logo import included).

import { spawnSync } from "node:child_process";
import { mkdirSync } from "node:fs";

mkdirSync("client/dist/assets", { recursive: true });

const css = spawnSync(
  "bun",
  [
    "x", "@tailwindcss/cli",
    "-i", "client/src/theme.css",
    "-o", "client/dist/assets/theme.css",
  ],
  { stdio: "inherit" },
);
if (css.status !== 0) {
  console.error("Tailwind build failed");
  process.exit(css.status ?? 1);
}

await Bun.build({
  entrypoints: ["client/src/main.tsx"],
  outdir: "client/dist",
  target: "browser",
  minify: true,
  define: { "process.env.NODE_ENV": '"production"' },
});

// Copy the HTML shell into dist, pointing its script tag at the bundle.
import { readFileSync, writeFileSync } from "node:fs";
const html = readFileSync("client/index.html", "utf8").replace(
  "./src/main.tsx",
  "./main.js",
);
writeFileSync("client/dist/index.html", html);

console.log("Client built into client/dist");
