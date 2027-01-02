import "../../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { terminal } from "../../command/flow.fixture.ts";
import { setupAnswer } from "../../shared/schema/setup.ts";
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
