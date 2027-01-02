import "../testing/setup.ts";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { actions } from "../server/actions/index.ts";
import { commandVersion } from "../shared/command-version.ts";
import { commands, run, type Tools } from "./commands.ts";

const read = (path: string) => readFileSync("plugin/" + path, "utf8");
const skill = read("skills/ducky/SKILL.md");
// What is between backquotes.
const code = [...skill.matchAll(/`([^`]+)`/g)].map(([, text]) => text);

test("No model sees the skill before its name is typed, and nothing else is in the plugin", () => {
  assert.deepEqual(readdirSync("plugin").toSorted(), [
    ...[".claude-plugin", ".codex-plugin", "skills"],
  ]);
  assert.deepEqual(readdirSync("plugin/skills"), ["ducky"]);
  const [, head] = skill.split(/^---$/m);
  assert.match(head, /^disable-model-invocation: true$/m);
  // It would allow a change without a question.
  assert.doesNotMatch(head, /allowed-tools/);
  assert.match(
    read("skills/ducky/agents/openai.yaml"),
    /^policy:\n {2}allow_implicit_invocation: false$/m,
  );
});

test("The plugin has the version of the command, for both tools", () => {
  const [claude, codex] = [".claude-plugin", ".codex-plugin"].map((folder) =>
    JSON.parse(read(folder + "/plugin.json")),
  );
  assert.deepEqual(claude, codex);
  // A plugin can also start programs from its manifest.
  assert.deepEqual(Object.keys(claude).toSorted(), [
    ...["author", "description", "license", "name", "repository", "version"],
  ]);
  assert.equal(claude.version.split(".")[0], String(commandVersion));
  const [, version] = /This plugin is for version (\d+)\./.exec(skill) ?? [];
  assert.equal(version, String(commandVersion));
});

test("The skill asks for the Node.js that the installation needs", () => {
  const needed = readFileSync(".nvmrc", "utf8").trim();
  assert.ok(skill.includes(`Node.js ${needed} or later`));
});

test("The skill names each command that has a code and can still happen at once", () => {
  const step = /^2\. \*\*Without a code\*\*.*$/m.exec(skill)?.[0] ?? "";
  // The help of a group and the list of `ducky do` say it for their own actions.
  const atOnce = commands.filter(
    ({ name, usage }) =>
      usage.includes("--confirm") &&
      actions.some(
        (a) => a.name === name && a.command === name && !a.needsCode,
      ),
  );
  assert.ok(atOnce.length);
  for (const { name } of atOnce)
    assert.ok(step.includes(`\`ducky ${name}\``), name);
});

test("Each command and each option that the skill names exists", async () => {
  const names = code.flatMap((c) => /^ducky ([a-z]+)/.exec(c)?.[1] ?? []);
  assert.ok(names.length);
  for (const name of names)
    assert.ok(
      commands.some((c) => c.name === name),
      `ducky ${name}`,
    );
  const help = String(await run(["help"], {} as Tools));
  const options = code.flatMap((c) => c.match(/--[a-z]+/g) ?? []);
  assert.ok(options.length);
  for (const option of options)
    assert.match(help, new RegExp(option + "\\b"), option);
});
