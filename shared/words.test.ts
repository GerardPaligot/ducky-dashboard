import "../testing/setup.ts";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  globSync,
  mkdirSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { folder } from "../testing/folder.ts";
import { said } from "./words.ts";

const root = fileURLToPath(new URL("..", import.meta.url));

test("Each text of a Mac has its own words for another computer", () => {
  const allow =
    "Allow it on your Mac, in System Settings, Privacy & Security, Files and Folders";
  for (const [text, expected] of [
    [
      `Your Mac waits for you to let Ducky read a folder. ${allow}, where Ducky can have the name node. Then try again.`,
      "This folder does not answer. Check its permissions, then try again.",
    ],
    [`${allow}. Then try again.`, "Check its permissions, then try again."],
    ["changes the macOS\n  services.", "changes the services of Ducky."],
    ["macOS did not start it.", "This computer did not start it."],
    ["Check its Keychain access.", "Check its sign-in."],
    ["such as ~/.zshrc.", "such as ~/.bashrc, or ~/.zshrc with zsh."],
    ["This Mac, this\n  Mac", "This computer, this\n  computer"],
    [
      "Your Mac, your Mac, The Mac, the Mac's",
      "Your Ducky computer, your Ducky computer, The Ducky computer, the Ducky computer's",
    ],
    ["a busy Mac", "a busy computer"],
    // Names of the code, and other words.
    ["onThisMac, isOfThisMac, Macintosh", "onThisMac, isOfThisMac, Macintosh"],
  ])
    assert.equal(said(text), expected);
});

const onlyOnMac = /\bMac\b|macOS|System Settings|Keychain|(?<!or ~\/)\.zshrc/;
// About another computer that is a Mac, also when Ducky runs on Linux.
const ofOther = /on the screen of \$\{name\}|macOS keeps Ducky out of/;
const withoutComments = (code: string) =>
  code.replace(/\/\*[^]*?\*\//g, "").replace(/(^|\s)\/\/.*$/gm, "$1");

test("No text of a Mac is left on another computer", () => {
  // The device of a browser, and the list itself.
  const others = ["server/routes/devices.ts", "shared/words.ts"];
  const files = globSync("{browser,server,services,shared}/**/*.{ts,tsx,mjs}", {
    cwd: root,
  }).filter(
    (path) => !/\.(test|fixture)\.tsx?$/.test(path) && !others.includes(path),
  );
  assert.ok(files.length > 200);
  const left = files.flatMap((path) =>
    said(withoutComments(readFileSync(join(root, path), "utf8")))
      .split("\n")
      .filter((line) => onlyOnMac.test(line) && !ofOther.test(line))
      .map((line) => `${path}: ${line.trim()}`),
  );
  assert.deepEqual(
    left,
    [],
    "Add a line to `said` in shared/words.ts. Do not change the text.",
  );
});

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
