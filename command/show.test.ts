import "../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { garden, many, principle } from "../server/compass.fixture.ts";
import { studio } from "../server/designs.fixture.ts";
import { cleanup, gardener } from "../server/garden.fixture.ts";
import { rule, start } from "../server/lessons.fixture.ts";
import { world } from "../server/workflows.fixture.ts";
import { refuses, shown, terminal, twice } from "./flow.fixture.ts";

test("run starts what the form of the Overview would, and nothing before its code", async (t) => {
  const s = await studio(t);
  const { act } = terminal(s);
  const bot = s.bots[0].name;
  const text = "Explain the cache.";
  const before = s.state.started.length;
  await refuses(act, ["run", text, "--bot", "Nobody"], /Nobody/);
  await refuses(
    act,
    ["run", text, "--bot", bot, "--use", "Review the change"],
    /can only do this/,
  );
  const { shown: seen, result } = await twice(act, "run", text, "--bot", bot);
  assert.equal(s.state.started.length, before + 1);
  const { prompt } = s.state.started.at(-1)!;
  assert.equal(seen.prompts[0].text, prompt);
  assert.ok(prompt.endsWith(text));
  assert.match(seen.title, new RegExp(`^Starts ${bot} without a task`));
  assert.equal(result.says, "The agent started.");
  assert.ok(result.ids.agent);
  // Without a bot, it has the standard tool, as the form.
  const { shown: plain } = await twice(act, "run", "Explain the page.");
  assert.match(plain.title, /^Starts an agent without a task/);
});

test("show-design and show-agent ask the tool to open a window", async (t) => {
  const s = await studio(t, { tool: "orca" });
  await s.designed();
  const { act } = terminal(s);
  const agent = s.state.agents.at(-1)!.id;
  const orca = s.services.orchestrators.find((o) => o.id === "orca")!;
  orca.open = async ({ id }) => void s.state.opened.push([id]);
  for (const [count, args] of [
    ["show-design", "1"],
    ["show-agent", agent],
  ].entries()) {
    const open = await act("do", ...args);
    assert.deepEqual(
      [open.code, open.text],
      [0, "It is open on the computer of Ducky.\n"],
    );
    assert.equal(s.state.opened.length, count + 1);
  }
  assert.deepEqual(s.state.opened.at(-1), [agent]);
  await refuses(act, ["do", "show-agent", "nobody"], /agent/);
});

test("write-rules sends the accepted rules, and only once the owner decided about each", async (t) => {
  const l = await start(t);
  const { act } = terminal(l.w);
  await refuses(act, ["do", "write-rules", "rules"], /no accepted rules/);
  await l.w.post("lessons", { type: "learn", projectId: l.w.project.id });
  await l.ask({ rules: [rule([101, 102, 103], { text: "Name each list." })] });
  l.w.end(l.w.agent(l.learners()[0].requestId));
  await l.w.observe();
  await refuses(act, ["do", "write-rules", "rules"], /Accept or refuse/);
  const [{ id }] = (await l.last())!.rules;
  await twice(act, "approve", id);
  const bot = l.w.bots[0].name;
  await refuses(act, ["do", "write-rules", "rules"], /Choose a teammate/);
  const { shown: seen, result } = await twice(
    ...([act, "do", "write-rules", "rules", bot] as const),
  );
  assert.match(seen.title, /to write the rules that you accepted\.$/);
  assert.match(seen.prompts[0].text, /Name each list\./);
  assert.equal(result.says, "An agent writes the rules.");
  assert.equal((await l.last())!.state.kind, "applied");
});

test("write-rules writes the accepted principles too", async (t) => {
  const g = await garden(t);
  g.decided(many(6));
  const { act } = terminal(g);
  await twice(act, "do", "compass-propose");
  const { body } = await g.askAs();
  const [choice] = body.decisions as { id: string }[];
  await g.askAs({
    principles: [principle("Offline first", [{ choice: choice.id }])],
    ...{ goals: [], questions: [] },
  });
  g.end(g.agent(g.compassAgents()[0].requestId));
  await g.observe();
  const { proposal } = (await g.view()) as never as {
    proposal: { principles: { id: string }[] };
  };
  const [line] = proposal.principles;
  await twice(act, "do", "compass-decide", line.id, "accepted");
  const { result } = await twice(
    act,
    "do",
    "write-rules",
    "principles",
    g.bots[0].name,
  );
  assert.equal(result.says, "An agent writes the files.");
});

test("write-cleanup accepts one cleanup and starts its agent", async (t) => {
  const g = await gardener(t);
  g.merge(2);
  const { act } = terminal(g);
  await twice(act, "do", "garden-look");
  await g.askGardener({ cleanups: [cleanup("One name"), cleanup("Two")] });
  g.end(g.agent(g.gardeners()[0].requestId));
  await g.observe();
  await refuses(act, ["do", "write-cleanup", "Three"], /One name/);
  const { shown: seen } = await twice(
    act,
    "do",
    "write-cleanup",
    "One name",
    g.bots[0].name,
  );
  assert.match(seen.title, /to do the cleanup “One name”\.$/);
  const [one, two] = (await g.read()).garden!.cleanups;
  assert.deepEqual([one.state.kind, two.state.kind], ["applied", "proposed"]);
});

test("show prints what the page reads, and with --json the same bytes", async (t) => {
  const w = await world(t);
  w.state.listed = true;
  const { taskId } = await w.launch();
  await shown(w);
  const { ducky } = terminal(w);
  const own = "project=" + w.project.id;
  const same = async (path: string, ...args: string[]) => {
    const answer = await fetch(w.page().origin + "/api/" + path);
    assert.equal(
      await ducky("show", ...args, "--json"),
      await answer.text(),
      args.join(" "),
    );
    assert.ok(await ducky("show", ...args), args.join(" "));
  };
  const task = encodeURIComponent(taskId!);
  await same("costs/project?" + own, "costs");
  await same(`costs/task?${own}&task=${task}`, "costs", "1");
  await same("history?of=" + task, "history", "1");
  await same("results?" + own, "results");
  await same("refusals?" + own, "refusals");
  await same("events?" + own, "events");
  await same("lessons/corrections?" + own, "corrections");
  await same("own-bots/skills?" + own, "skills");
  const { runs } = JSON.parse(await ducky("show", "history", "1", "--json"));
  await same(`workflows/${runs[0].id}/findings`, "findings", "1");
  const trees = JSON.parse(await ducky("show", "worktrees", "--json"));
  assert.deepEqual(Object.keys(trees), ["check", "sizes", "run"]);
  assert.match(await ducky("show"), /^ducky show costs \[task\]\n/);
  await assert.rejects(ducky("show", "costs", "1", "2"), /Use it like this/);
  await assert.rejects(ducky("show", "nothing"), /nothing with this name/);
});
