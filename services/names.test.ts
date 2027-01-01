import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { services } from "./index.ts";

const root = fileURLToPath(new URL("..", import.meta.url));

// Every way to name a service, by its folder: its name, its ID, its command and its site.
// A comment counts too, because it says what the code relies on.
const names: Record<string, RegExp> = {
  asana: /asana/gi,
  github: /github|\bgh\b/gi,
  mylist: /\bmylist\b|mylist[A-Z]|my own list/gi,
  orca: /\borca\b|orca[A-Z]/gi,
  paseo: /paseo/gi,
};

// The files that may name one, with what each may say and why.
const allowed: Record<string, { why: string; says: string[] }> = {
  "browser/components/ToolLogo.tsx": {
    why: "The logos of the agent tools, with their licence.",
    says: ["github", "orca", "paseo"],
  },
  "browser/components/TrackerLogo.tsx": {
    why: "The logos of the tasks, with their licence.",
    says: ["asana", "github"],
  },
  "server/index.ts": {
    why: "Ducky itself comes from GitHub, whatever its projects use.",
    says: ["github"],
  },
  "server/updates.ts": {
    why: "The same, for its own updates.",
    says: ["gh"],
  },
  "server/storage/projects.ts": {
    why: "Columns and copies of older databases, which keep their names.",
    says: ["asana", "github", "orca", "paseo"],
  },
  "shared/lessons.ts": {
    why: "How a secret of GitHub begins, so that no text with one is kept.",
    says: ["gh", "github"],
  },
  "shared/schema/computers.ts": {
    why: "The fields of settings.json that turn on a tool on another computer.",
    says: ["orca", "paseo"],
  },
  "shared/schema/local.ts": {
    why: "The stored name of a place, from before the services.",
    says: ["github"],
  },
};

// Tests, their data and the sample data of the demo can name what they like.
const isData = (file: string) =>
  /\.test\.ts$|\.fixture\.ts$|^browser\/demo\/|^server\/fixture\.ts$/.test(
    file,
  );

const filesIn = (folder: string) =>
  readdirSync(join(root, folder), { recursive: true, encoding: "utf8" })
    .map((file) => folder + "/" + file)
    .filter((file) => /\.tsx?$/.test(file) && !isData(file));

const files = ["browser", "server", "shared"].flatMap(filesIn);

// Each name once, but not those of the service in `own`.
function said(file: string, own?: string) {
  const text = readFileSync(join(root, file), "utf8");
  const found = Object.entries(names).flatMap(([folder, pattern]) =>
    folder === own ? [] : (text.match(pattern) ?? []),
  );
  return [...new Set(found.map((name) => name.toLowerCase()))].sort();
}

test("Only the folder of a service names it", () => {
  const wrong = files.flatMap((file) =>
    said(file)
      .filter((name) => !allowed[file]?.says.includes(name))
      .map((name) => `${file} says ${name}`),
  );
  assert.deepEqual(
    wrong,
    [],
    "Ask the role in services/index.ts instead, or add an optional part to services/contract.ts.",
  );
});

test("A service names no other one", () => {
  for (const { folder } of services)
    for (const file of filesIn("services/" + folder))
      assert.deepEqual(said(file, folder), [], file);
});

test("Every exception is still needed", () => {
  for (const [file, { says }] of Object.entries(allowed))
    assert.deepEqual(said(file), says, file);
});

test("The search knows each service in the list", () => {
  for (const { command, folder, name } of services)
    for (const text of [name, command])
      assert.match(text, new RegExp(names[folder], "i"));
});
