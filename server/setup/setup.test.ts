import "../../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { refuses, terminal, twice } from "../../command/flow.fixture.ts";
import { setupAnswer } from "../../shared/schema/setup.ts";
import { known } from "../lost.fixture.ts";
import { world } from "../workflows.fixture.ts";

test("Each group shows what Ducky has, as text and as JSON", async (t) => {
  const w = await world(t);
  const { ducky } = terminal(w);
  const shows = async (args: string[], ...wanted: RegExp[]) => {
    const text = await ducky(...args);
    for (const one of wanted) assert.match(text, one, args.join(" "));
    const answer = JSON.parse(await ducky(...args, "--json"));
    assert.deepEqual(setupAnswer.parse(answer), answer);
    assert.ok(text.startsWith(answer.title), args.join(" "));
  };
  const [writer, reviewer] = w.bots;
  await shows(
    ["settings", "limits"],
    /limits\.reviewers {2}Reviewers for one task: 6\n {6}Default: 6\n {6}Allowed: 1 to 10\n/,
    /limits\.agents {2}Agents at the same time: 3\n.*\n {6}Allowed: 1 to 20, none/,
  );
  await shows(
    ["settings"],
    /workflow\.review {2}Review: Bot 2\n/,
    /Change: ducky do star <on or off>/,
  );
  await shows(["project"], /example\/app/);
  await shows(["project", "show", w.project.name], /project\.tasks {2}Tasks:/);
  await shows(["bot"], /Bot 1: Implementer · /);
  await shows(
    ["bot", "show", reviewer.name],
    /instructions {2}Instructions: Be brief\./,
    /review\.lines /,
  );
  await shows(["team"], /My team/);
  await shows(["computer"], /Ducky uses no other computer\./);
  await shows(["device"], /No device is paired\./);
  await shows(["account"], /Codex: codex, can be used/);
  await shows(["list"], /Ducky has no list of yours yet\./);
  await shows(["learned"], /^What /);
  await shows(["update"], /does not run from a release/);
  await assert.rejects(ducky("bot", "show", "Bot 11"), {
    message: /There is no bot with the name Bot 11 here\. Did you mean Bot 1\?/,
  });
  await assert.rejects(ducky("settings", "limit"), /Did you mean limits\?/);
  assert.ok(writer);
});

test("A Ducky without a project gets its first one with the command", async (t) => {
  const w = await world(t);
  const { act, ducky } = terminal(w);
  const removed = await twice(act, "project", "remove", w.project.name);
  assert.equal(removed.result.says, `Removed ${w.project.name}.`);
  assert.match(await ducky("project"), /Ducky has no project yet\./);
  const add = ["project", "add", w.root];
  const before = await twice(act, ...add);
  assert.match(before.shown.lines.join("\n"), /Tasks: .*, as before/);
  assert.match(await ducky("project"), /example\/app/);
  // The same again has nothing to add.
  const input = async () => Buffer.from('{"tasks":"later"}');
  const again = terminal(w, { input });
  await refuses(again.act, [...add, "--stdin"], /already in Ducky/);
  // Another list is a choice of the owner, so Ducky does not guess it.
  await refuses(act, add, /^Choose .* --stdin/);
});

test("set changes the services of a project, and asks before it removes one", async (t) => {
  const w = await world(t);
  const { act, ducky } = terminal(w);
  const set = (...args: string[]) => act("set", ...args);
  const list = async () =>
    JSON.parse(await ducky("settings", "project", "--json")).sections[0].rows;
  const valueOf = async (key: string) =>
    (await list()).find((r: { key: string }) => r.key === key).value;
  await refuses(
    act,
    ["set", "project.task", "none"],
    /Did you mean project\.tasks\?/,
  );
  await refuses(act, ["set", "project.tools", "pasea"], /Did you mean paseo\?/);
  await refuses(act, ["set", "project.tasks", "asana"], /asana:project:<ID>/);
  await refuses(act, ["set", "project.star", "on"], /ducky do star/);
  const [tools, tasks] = [
    await valueOf("project.tools"),
    await valueOf("project.tasks"),
  ];
  await refuses(act, ["set", "project.tools", ...tools], /already so/);
  const left = await twice(act, "set", "project.tools", "none");
  assert.equal(left.result.says, `Agents: ${tools.join(", ")} → none`);
  assert.deepEqual(await valueOf("project.tools"), []);
  // It removes nothing, so it happens at once.
  assert.deepEqual(await set("project.tools", ...tools), {
    ...{ code: 0, text: `Agents: none → ${tools.join(", ")}\n` },
  });
  const asked = JSON.parse((await set("project.tasks", "none", "--json")).text);
  assert.equal(asked.state, "shown");
  // Somebody changes it on the page meanwhile.
  await w.post("projects/services", {
    ...{ projectId: w.project.id, tools: [], tasks: w.project.tasks },
  });
  const late = await set(
    "project.tasks",
    "none",
    "--json",
    "--confirm",
    asked.code,
  );
  assert.equal(JSON.parse(late.text).state, "changed");
  assert.equal(await valueOf("project.tasks"), tasks);
});

test("set changes the workflow, who decides and the limits of a project", async (t) => {
  const w = await world(t);
  const { act, ducky } = terminal(w);
  const twice = known(w);
  const set = (key: string, ...value: string[]) =>
    twice(act, "set", key, ...value);
  const valueOf = async (key: string) => {
    const [group] = key.split(".");
    const text = await ducky("settings", group, "--json");
    const rows: { key: string; value: unknown }[] =
      JSON.parse(text).sections[0].rows;
    return rows.find((r) => r.key === key)?.value;
  };
  const reviewer = w.bots[1].name;
  await act("set", "workflow.review", "none");
  assert.deepEqual(await valueOf("workflow.review"), []);
  await refuses(
    act,
    ["set", "workflow.review", "Bot 22"],
    /Did you mean Bot 2/,
  );
  const back = await set("workflow.review", reviewer);
  assert.equal(back.result.says, `Review: none → ${reviewer}`);
  await refuses(act, ["set", "decide.merge", "lead"], /no Chief of Staff/);
  await refuses(act, ["set", "start.stack", "on"], /./);
  const boss = ["chief", "Boss"];
  await twice(act, "bot", "add", ...boss);
  await set("workflow.final", "Boss");
  const merges = await set("decide.merge", "lead");
  assert.match(merges.shown.warnings[0], /nobody else looks/);
  assert.equal(await valueOf("decide.merge"), "lead");
  await set("decide.answer", "lead");
  await set("decide.design", "later");
  const files = ["docs/", "*.sql"];
  await act("set", "decide.never-merge", ...files);
  assert.deepEqual(await valueOf("decide.never-merge"), files);
  await set("decide.never-merge", "docs/");
  await refuses(act, ["set", "limits.reviewers", "11"], /Allowed: 1 to 10/);
  await set("limits.reviewers", "7");
  await act("set", "limits.running", "2");
  await set("limits.running", "same");
  assert.equal(await valueOf("limits.running"), "same");
  await act("set", "start.refine", "off");
  assert.equal(await valueOf("start.refine"), "off");
});
