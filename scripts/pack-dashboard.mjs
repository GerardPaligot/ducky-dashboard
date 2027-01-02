// Packs the dashboard into one file, in the folder of the page that it serves. `npm run build`
// runs it after Vite, which empties that folder. A version with this file has a dashboard.
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { said } from "../shared/words.ts";

const root = new URL("..", import.meta.url);

// For a release on a computer that is not a Mac, as in `vite.config.ts`.
const words = {
  name: "ducky-words",
  setup: ({ onLoad }) =>
    onLoad({ filter: /\.ts$/ }, async ({ path }) =>
      path.includes("/node_modules/")
        ? undefined
        : { contents: said(await readFile(path, "utf8")), loader: "ts" },
    ),
};

await build({
  entryPoints: [fileURLToPath(new URL("command/dashboard/index.ts", root))],
  outfile: fileURLToPath(new URL("dist/command/dashboard.mjs", root)),
  ...{ bundle: true, platform: "node", format: "esm", target: "node24" },
  logLevel: "warning",
  plugins: process.env.DUCKY_WORDS === "computer" ? [words] : [],
});
