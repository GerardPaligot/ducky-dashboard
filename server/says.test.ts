import "../testing/setup.ts";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { folder } from "../testing/folder.ts";

const root = fileURLToPath(new URL("..", import.meta.url));

test("The service changes the words of the code, and never those of the owner", () => {
  const app = folder("words");
  for (const name of ["server", "shared", "node_modules/other"])
    mkdirSync(join(app, name), { recursive: true });
  for (const name of ["server/says.ts", "shared/words.ts"])
    copyFileSync(join(root, name), join(app, name));
  symlinkSync(join(root, "node_modules/tsx"), join(app, "node_modules/tsx"));
  writeFileSync(join(app, "package.json"), '{"type":"module"}');
  writeFileSync(
    join(app, "node_modules/other/index.js"),
    'export const other = "this Mac";',
  );
  writeFileSync(
    join(app, "server/text.ts"),
    "export const text: string = `Open it on this\nMac.`;",
  );
  writeFileSync(
    join(app, "server/index.ts"),
    `import { other } from "other";
import { text } from "./text.ts";
const [title] = process.argv.slice(2);
console.log(JSON.stringify([text, other, title, "On your Mac: " + title]));`,
  );
  const title = "Crash on this Mac";
  const printed = execFileSync(
    process.execPath,
    [
      ...["--import", "tsx", "--import", "./server/says.ts"],
      ...["server/index.ts", title],
    ],
    { cwd: app, encoding: "utf8" },
  );
  assert.deepEqual(JSON.parse(printed), [
    ...["Open it on this\ncomputer.", "this Mac", title],
    "On your Ducky computer: " + title,
  ]);
});
