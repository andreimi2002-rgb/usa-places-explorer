// Copies browser assets that bundlers cannot resolve on their own into public/vendor/ (generated, not committed).
// MapLibre GL renders tiles in a module Web Worker shipped as a standalone file (BSD-3-Clause).
import { copyFileSync, mkdirSync, readFileSync } from "node:fs";
const version = JSON.parse(readFileSync("node_modules/maplibre-gl/package.json", "utf8")).version;
mkdirSync("public/vendor", { recursive: true });
copyFileSync("node_modules/maplibre-gl/dist/maplibre-gl-worker.mjs", `public/vendor/maplibre-gl-worker-${version}.mjs`);
console.log(`vendor: maplibre-gl-worker-${version}.mjs`);
