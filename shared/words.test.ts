import "../testing/setup.ts";
import assert from "node:assert/strict";
import { globSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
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
