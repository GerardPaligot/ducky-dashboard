import "../../testing/setup.ts";
import assert from "node:assert/strict";
import { globSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { matchPath } from "../../shared/paths.ts";
import { commands } from "../commands.ts";
import { shownNames } from "../show.ts";
import { actions } from "../../server/actions/index.ts";
import { addresses, findCall } from "./addresses.ts";
import { addressOf, callsPath } from "../../shared/page-calls.ts";
import { direct } from "./direct.ts";

// There is one door to the service: the code of the command.

const root = join(import.meta.dirname, "../..");
const files = (pattern: string) =>
  globSync(pattern, { cwd: root })
    .filter((file) => !/\.(test|fixture)\.tsx?$/.test(file))
    .map((file) => ({ file, text: readFileSync(join(root, file), "utf8") }));

const page = files("browser/**/*.{ts,tsx}").filter(
  ({ file }) => !file.startsWith("browser/demo/"),
);

// It only gets shorter. Lower this number with it.
const still = 23;

test("The page calls directly only the addresses of the list, which gets shorter", () => {
  assert.equal(direct.length, still);
  const paths = direct.map((one) => one.split(" ")[1]);
  for (const { file, text } of page)
    for (const [, whole] of text.matchAll(/["'`](\/api\/[^"'`?]*)/g)) {
      // A part that the page fills can be an ID or a name.
      const path = whole.replaceAll(/\$\{[^}]*\}/g, "0").replace(/\/$/, "/0");
      assert.ok(
        paths.some(
          (one) =>
            matchPath(one, path) ||
            // The code adds the last parts.
            one.startsWith(
              whole.split("${")[0] + (/[/}]$/.test(whole) ? "" : "/"),
            ),
        ),
        `${file} has ${whole}`,
      );
    }
});

const find = (method: string, address: string) =>
  findCall({ method, url: new URL(address, "http://127.0.0.1") })?.path;

test("Each call of the page goes to its address, and to no other one", () => {
  const values = { id: "a/b", task: "owner/app#7" };
  assert.equal(
    find("GET", addressOf("task", values)),
    "/api/projects/a%2Fb/tasks/owner%2Fapp%237",
  );
  assert.equal(
    find("GET", addressOf("project", { id: "1", now: true })),
    "/api/projects/1?now=1",
  );
  for (const id of ["", ".", ".."])
    assert.equal(find("GET", addressOf("task", { id, task: "x" })), undefined);
  for (const wrong of ["task?id=1", "known?more=1", "toString", "", "x"])
    assert.equal(find("GET", callsPath + wrong), undefined, wrong);
  assert.equal(find("POST", addressOf("known")), undefined);
  // What the page does not know, it does not say.
  assert.equal(
    addressOf("folder", { path: "/work/a b", computer: undefined }),
    callsPath + "folder?path=%2Fwork%2Fa+b",
  );
});

test("Each call of the page has a command that exists, or a reason", () => {
  const done = new Set(actions.map((a) => a.name));
  for (const [call, address] of Object.entries(addresses)) {
    if ("why" in address) continue;
    const [name, what] = address.command.split(" ");
    assert.ok(
      commands.some((c) => c.name === name),
      call,
    );
    if (name === "show") assert.ok(shownNames.includes(what), call);
    else if (name === "do") assert.ok(done.has(what), call);
    else assert.equal(what, undefined, call);
  }
});

// The service writes each prompt, and the page shows it. The demo stands in for the service.
test("No file of the page writes a prompt", () => {
  const writers =
    /\b(ask(Idea|Proposal)|chat(Message|Prompt|Rules)|commitPrompt|globalPrompt|launchPrompt|prompt(For|sOf)|publishPrompt|stepsAfter|write(Prompts|Start))\b/;
  for (const { file, text } of page) assert.doesNotMatch(text, writers, file);
});

test("Only the code of the command talks to the service", () => {
  const allowed: Record<string, string> = {
    "command/doors.ts":
      "It looks if another service answers, and asks nothing.",
  };
  const asks = files("{before,browser,command,server,shared}/**/*.{ts,tsx}")
    .filter(({ text }) => /socketPath|\bconnect\(path\)/.test(text))
    .map(({ file }) => file);
  assert.deepEqual(asks.sort(), [
    ...[...Object.keys(allowed), "command/service.ts"].sort(),
  ]);
});
