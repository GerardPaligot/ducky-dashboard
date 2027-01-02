import "../../testing/setup.ts";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { refuses, terminal, twice } from "../../command/flow.fixture.ts";
import { cut, known } from "../lost.fixture.ts";
import { world, type World } from "../workflows.fixture.ts";

// A project with a setup of its own, and its file.
async function exported(w: World) {
  const { act, ducky } = terminal(w);
  await twice(act, "bot", "add", "chief", "Boss");
  await twice(act, "set", "workflow.final", "Boss");
  await twice(act, "set", "decide.merge", "lead");
  await act("set", "decide.never-merge", "docs/");
  await act("set", "limits.running", "2");
  await act("set", "start.refine", "off");
  const path = join(w.root, "setup.json");
  assert.match(await ducky("setup", "export", path), /^Wrote /);
  return path;
}

const asJson = (text: string) => JSON.parse(text);

test("An export of one project is the setup of another one, and of a team", async (t) => {
  const w = await world(t);
  const path = await exported(w);
  const file = asJson(readFileSync(path, "utf8"));
  const { act, ducky } = terminal(w);
  await refuses(act, ["setup", "apply", path], /already has this setup/);

  const { id } = await w.addProject();
  const there = ["--project", id];
  const { result, shown } = await known(w)(
    ...([act, "setup", "apply", path, ...there] as const),
  );
  assert.match(result.says, /has this setup\./);
  assert.match(shown.warnings.join("\n"), /This Mac|merges|people/i);
  assert.ok(shown.prompts.length);
  const other = asJson(await ducky("setup", "export", ...there));
  assert.deepEqual(other, file);

  await twice(act, "team", "add", "Crew");
  const team = ["--team", "Crew"];
  await twice(act, "setup", "apply", path, ...team);
  await twice(act, "team", "follow", "Crew");
  await twice(act, "team", "follow", "Crew", ...there);
  const [first] = file.bots;
  const changed = { ...first, instructions: "Look at the dates." };
  const next = join(w.root, "next.json");
  const write = (bot: object) =>
    writeFileSync(next, JSON.stringify({ ...file, bots: [bot], settings: {} }));
  write({ ...first, instructions: "Ask someone@example.com." });
  await refuses(act, ["setup", "apply", next, ...team], /an email address/);
  await twice(
    ...([act, "bot", "change", first.name, "instructions"] as const),
    ...["Ask someone@example.com.", "--where", "here"],
  );
  await assert.rejects(ducky("setup", "export"), /an email address/);
  await twice(act, "team", "take", first.name);
  write(changed);
  await refuses(act, ["setup", "apply", next], /follows Crew\./);
  await twice(act, "setup", "apply", next, ...team);
  for (const place of [[], there, team]) {
    const { bots } = asJson(await ducky("setup", "export", ...place));
    const bot = bots.find((b: { name: string }) => b.name === first.name);
    assert.equal(bot.instructions, "Look at the dates.");
  }
});

test("A file is applied whole or not at all, and the code says which one later", async (t) => {
  const w = await world(t);
  const path = await exported(w);
  const { id } = await w.addProject();
  const there = ["--project", id];
  const { act, ducky } = terminal(w);
  const now = () => ducky("setup", "export", ...there);
  const before = await now();
  const apply = ["setup", "apply", path, ...there];
  const ask = async () => asJson((await act(...apply, "--json")).text).code;
  const confirm = (code: string) => act(...apply, "--json", "--confirm", code);

  w.sql(
    "CREATE TRIGGER broken BEFORE INSERT ON setups BEGIN SELECT RAISE(ABORT, 'full'); END",
  );
  const failed = await ask();
  const { text } = await confirm(failed);
  assert.notEqual(asJson(text).state, "done");
  assert.equal(await now(), before);
  cut(w);
  // Nothing was saved, so the code says so.
  const later = asJson((await confirm(failed)).text);
  assert.equal(later.state, "refused", JSON.stringify(later));
  assert.equal(await now(), before);
  w.sql("DROP TRIGGER broken");

  // The page changes a bot between the code and its use.
  const code = await ask();
  await act("set", "limits.reviewers", "2", ...there);
  assert.equal(asJson((await confirm(code)).text).state, "changed");
  assert.deepEqual(asJson(await now()).bots, asJson(before).bots);
  // The plan of the confirmation is not the last one before the save.
  const late = await w.post("setup/apply", {
    ...{ id: randomUUID(), sourceId: w.root, file: asJson(before) },
    ...{ seen: "before", ids: {} },
  });
  assert.equal(late.status, 409, JSON.stringify(late.body));
  assert.match(late.body.error, /^Something changed\./);
  const last = await ask();
  assert.equal(asJson((await confirm(last)).text).state, "done");
  cut(w);
  assert.equal(asJson((await confirm(last)).text).state, "done");
});
