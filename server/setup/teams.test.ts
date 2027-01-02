import "../../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { refuses, terminal } from "../../command/flow.fixture.ts";
import { world } from "../workflows.fixture.ts";
import { known } from "../lost.fixture.ts";

type Row = { key: string; value: string | string[] };

test("A bot changes alone, only here, or in its team with every project", async (t) => {
  const w = await world(t);
  const { act, ducky } = terminal(w);
  const twice = known(w);
  const fieldOf = async (bot: string, key: string, ...place: string[]) => {
    const shown = await ducky("bot", "show", bot, ...place, "--json");
    const rows: Row[] = JSON.parse(shown).sections[0].rows;
    return rows.find((r) => r.key === key)!.value;
  };
  const change = (...args: string[]) => twice(act, "bot", "change", ...args);
  const [writer, reviewer] = w.bots.map((b) => b.name);
  // Alone: it gives no right, so it happens at once.
  const quiet = await act("bot", "change", reviewer, "picture", "shrimp");
  assert.match(quiet.text, /^Picture: \S+ → shrimp\n$/);
  await refuses(
    act,
    ["bot", "change", reviewer, "pictur", "shrimp"],
    /picture\?/,
  );
  await refuses(act, ["bot", "change", reviewer, "comments", "of"], /off/);
  const told = await change(reviewer, "instructions", "Look twice.");
  assert.equal(told.shown.prompts[0].text, "Look twice.");
  assert.equal(await fieldOf(reviewer, "instructions"), "Look twice.");

  await twice(act, "team", "add", "Crew");
  await twice(act, "team", "copy", "Crew");
  const joined = await twice(act, "team", "follow", "Crew");
  assert.match(joined.result.says, /follows Crew\./);
  const team = ["--team", "Crew"];
  assert.equal(await fieldOf(reviewer, "instructions", ...team), "Look twice.");

  const ask = ["bot", "change", reviewer, "instructions", "Look once."];
  await refuses(act, ask, /--where here .* --where team/);
  const all = await twice(act, ...ask, "--where", "team");
  assert.match(all.shown.lines.join("\n"), new RegExp(`${reviewer} changes`));
  assert.equal(await fieldOf(reviewer, "instructions"), "Look once.");
  assert.equal(await fieldOf(reviewer, "instructions", ...team), "Look once.");

  const here = ["instructions", "Only here.", "--where", "here"];
  await change(reviewer, ...here);
  assert.equal(await fieldOf(reviewer, "instructions"), "Only here.");
  assert.equal(await fieldOf(reviewer, "instructions", ...team), "Look once.");

  await twice(act, "team", "take", reviewer);
  assert.equal(await fieldOf(reviewer, "instructions"), "Look once.");
  await twice(act, "team", "more", reviewer, "And this.");
  const both = "Look once.\n\nAnd this.";
  assert.equal(await fieldOf(reviewer, "instructions"), both);
  // The team never gets what only this project adds.
  await change(reviewer, "picture", "worm", "--where", "team");
  assert.equal(await fieldOf(reviewer, "instructions", ...team), "Look once.");
  await twice(act, "team", "skip", reviewer);
  await assert.rejects(ducky("bot", "show", reviewer), /There is no bot/);
  await twice(act, "team", "take", reviewer);

  const renamed = ["bot", "rename", writer, "Mason"];
  await refuses(act, renamed, /--where team/);
  await twice(act, ...renamed, "--where", "team");
  assert.equal(await fieldOf("Mason", "name"), "Mason");
  await twice(act, "team", "own", "workflow");
  await refuses(act, ["team", "remove", "Crew"], /follows Crew/);
  await twice(act, "team", "leave");
  await refuses(act, ["team", "leave"], /follows no team/);
  await act("team", "rename", "Crew", "Old crew");
  await twice(act, "team", "remove", "Old crew");
  assert.doesNotMatch(await ducky("team"), /crew/);
});

test("A bot is added with what the page suggests, and deleted", async (t) => {
  const w = await world(t);
  const { act, ducky } = terminal(w);
  const twice = known(w);
  await refuses(act, ["bot", "add", "reviwer"], /Did you mean reviewer\?/);
  const { result, shown } = await twice(act, "bot", "add", "tester", "Rat");
  assert.match(shown.lines.join("\n"), /Agent tool: \S+\n/);
  assert.ok(result.ids.bot);
  assert.match(await ducky("bot"), /Rat: Tester/);
  await refuses(act, ["bot", "rename", "Rat", w.bots[0].name], /is called/);
  await refuses(
    act,
    ["bot", "change", "Rat", "account", "nobody"],
    /cannot be nobody/,
  );
  await refuses(act, ["bot", "change", "Rat", "kind", "own-job"], /--stdin/);
  const input = async () =>
    Buffer.from(
      JSON.stringify({
        fields: {
          ...{ kind: "own-job", instructions: "Count the files." },
          ...{ "job.on": "project", "job.when": "Each week" },
        },
      }),
    );
  const job = await twice(
    terminal(w, { input }).act,
    ...["bot", "change", "Rat", "--stdin"],
  );
  assert.match(job.shown.warnings.join("\n"), /start it by itself/);
  await twice(act, "bot", "delete", "Rat");
  assert.doesNotMatch(await ducky("bot"), /Rat/);
});

test("A harness is JSON, and a project can have the one of its team again", async (t) => {
  const w = await world(t);
  const custom = {
    plugins: { codex: "crew" },
    uses: { build: { skill: "write", note: "Be quick." } },
  };
  const input = async () => Buffer.from(JSON.stringify(custom));
  const { act, ducky } = terminal(w, { input });
  const twice = known(w);
  await refuses(act, ["set", "harness", "other"], /ducky, same, or JSON/);
  const set = await twice(act, "set", "harness", "--stdin");
  assert.match(set.result.says, /ducky → .*build: write/);
  await refuses(act, ["set", "harness", "same", "--team", "My team"], /JSON/);
  await twice(act, "set", "harness", "same");
  assert.match(await ducky("settings", "harness"), /harness {2}.*: ducky/);
});
