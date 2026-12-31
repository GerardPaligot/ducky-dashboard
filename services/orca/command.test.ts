import "../../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { isAway } from "../../server/computers/away.ts";
import { pretend } from "../../server/computers/pretend.fixture.ts";
import { createOrcaCommand } from "./command.ts";
import { command, install, orcaThere, runtimeId } from "./there.fixture.ts";

const paired = async () => runtimeId;
const list = ["account", "list", "--agent", "claude"];

test("Beside the screen reader of GNOME, only Orca runs", async () => {
  const there = pretend();
  const ran: string[] = [];
  const reader = install(there, "/usr/bin/orca");
  const link = install(there, "/account/.local/bin/orca", reader);
  for (const path of ["orca", reader, link])
    there.programs[path] = () => void ran.push(path);
  const state = orcaThere(there, "/opt/Orca/resources/bin/orca-ide");
  const ask = createOrcaCommand(there.link, paired);
  assert.deepEqual(await ask(list), { accounts: [], activeAccountId: null });
  await ask(list);
  assert.deepEqual(ran, []);
  // It is looked for once.
  assert.deepEqual(state.asked, [["status"], list, list]);
});

test("An Orca that the pairing does not reach is not asked about accounts", async () => {
  const there = pretend();
  const state = orcaThere(there);
  state.runtimeId = "another-orca";
  await assert.rejects(createOrcaCommand(there.link, paired)(list));
  assert.deepEqual(state.asked, [["status"]]);
  // The one that the pairing reaches can be the next one.
  const right = orcaThere(there, "/opt/orca-ide/resources/bin/orca-ide");
  await createOrcaCommand(there.link, paired)(list);
  assert.deepEqual(right.asked, [["status"], list]);
});

test("After a restart of Orca, its answer counts only once it is the paired one again", async () => {
  const there = pretend();
  const state = orcaThere(there);
  let known = runtimeId;
  const ask = createOrcaCommand(there.link, async () => known);
  await ask(list);
  state.runtimeId = "restarted";
  await assert.rejects(ask(list));
  await assert.rejects(ask(list));
  known = "restarted";
  await ask(list);
});

test("Without a command, or while the computer is away, nothing answers", async () => {
  const there = pretend();
  await assert.rejects(createOrcaCommand(there.link, paired)(list));
  orcaThere(there);
  there.become("away");
  await assert.rejects(createOrcaCommand(there.link, paired)(list), isAway);
  assert.ok(!there.state.asked.some((asked) => asked.startsWith(command)));
});
