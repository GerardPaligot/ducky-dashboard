import "../../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { isAway } from "../../server/computers/away.ts";
import { pretend } from "../../server/computers/pretend.fixture.ts";
import { createOrcaCommand } from "./command.ts";
import { command, install, orcaThere } from "./there.fixture.ts";

const list = ["account", "list", "--agent", "claude"];

test("Beside the screen reader of GNOME, only Orca runs", async () => {
  const there = pretend();
  const ran: string[] = [];
  const reader = install(there, "/usr/bin/orca");
  const link = install(there, "/account/.local/bin/orca", reader);
  for (const path of ["orca", reader, link])
    there.programs[path] = () => void ran.push(path);
  const state = orcaThere(there, "/opt/Orca/resources/bin/orca-ide");
  const ask = createOrcaCommand(there.link);
  assert.deepEqual(await ask(list), { accounts: [], activeAccountId: null });
  await ask(list);
  assert.deepEqual(ran, []);
  // It is looked for once.
  assert.deepEqual(state.asked, [["status"], list, list]);
});

test("An Orca that does not run is passed over, and looked for again", async () => {
  const there = pretend();
  const state = orcaThere(there);
  state.reachable = false;
  await assert.rejects(createOrcaCommand(there.link)(list), /No Orca answers/);
  assert.deepEqual(state.asked, [["status"]]);
  // The next one can be the right one.
  const right = orcaThere(there, "/opt/orca-ide/resources/bin/orca-ide");
  const ask = createOrcaCommand(there.link);
  await ask(list);
  assert.deepEqual(right.asked, [["status"], list]);
  // One that stops to answer is not the known one any more, and a refusal changes nothing.
  right.unlisted.push("codex");
  await assert.rejects(ask(["account", "list", "--agent", "codex"]));
  await ask(list);
  assert.equal(right.asked.filter(([group]) => group === "status").length, 1);
  right.answer = () => {
    throw Error("It stopped.");
  };
  await assert.rejects(ask(["agent", "list"]));
  await ask(list);
  assert.equal(right.asked.filter(([group]) => group === "status").length, 2);
});

test("A command there has the same limits as one here", async () => {
  const there = pretend();
  orcaThere(there);
  const limits: (number | undefined)[] = [];
  const { run } = there.link;
  const ask = createOrcaCommand({
    ...there.link,
    run: (asked) => {
      limits.push(asked.timeout);
      return run(asked);
    },
  });
  for (const args of [
    ["worktree", "ps"],
    ["worktree", "create"],
    ["agent", "launch"],
  ])
    await ask(args);
  assert.deepEqual(limits, [15_000, 15_000, 120_000, 120_000]);
});

test("Without a command, or while the computer is away, nothing answers", async () => {
  const there = pretend();
  await assert.rejects(createOrcaCommand(there.link)(list));
  orcaThere(there);
  there.become("away");
  await assert.rejects(createOrcaCommand(there.link)(list), isAway);
  assert.ok(!there.state.asked.some((asked) => asked.startsWith(command)));
});
