import "../testing/setup.ts";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { pathToFileURL } from "node:url";
import { world } from "../server/workflows.fixture.ts";
import { cannotTell, forOwner, type Signs } from "../shared/caller.ts";
import { folder } from "../testing/folder.ts";
import { asksPage } from "./flow.fixture.ts";
import { answering, silent } from "./socket.fixture.ts";

// The commands that are only for the owner, with the agent that each test names.

async function ducky(
  to: Record<string, string>,
  args: string[],
  signs: Signs,
  HOME = folder("home"),
) {
  const program = pathToFileURL(join(import.meta.dirname, "program.ts"));
  const file = join(folder("signs"), "command.mjs");
  writeFileSync(
    file,
    `import { program } from ${JSON.stringify(program.href)};
await program(async () => (${JSON.stringify(signs)}));\n`,
  );
  const command = spawn(process.execPath, ["--import", "tsx", file, ...args], {
    env: { PATH: process.env.PATH, ...to, HOME },
  });
  let [out, err] = ["", ""];
  command.stdout.on("data", (part) => (out += part));
  command.stderr.on("data", (part) => (err += part));
  const [code] = await once(command, "close");
  return { code, out, err };
}

const agent = (id: string): Signs => ({
  agents: [{ tool: "paseo", id }],
  unclear: false,
});
const nobody: Signs = { agents: [], unclear: false };
const refused = (says: string) => ({ code: 1, out: "", err: says + "\n" });

test("pair, event and show are refused to a bot, and work for the owner", async (t) => {
  const w = await world(t);
  const { requestId } = await w.launch();
  const bot = agent(w.agent(requestId));
  const to = asksPage(w.page());
  const event = ["event", "--project", w.project.name, "try.one"];
  const answers = await Promise.all([
    ducky(to, ["pair", "run"], bot),
    ducky(to, event, bot),
    ducky(to, ["show", "refusals", "--project", w.project.name], bot),
    ducky(to, event, { agents: [], unclear: true }),
  ]);
  assert.deepEqual(
    answers,
    [forOwner, forOwner, forOwner, cannotTell].map(refused),
  );
  const events = async () =>
    (await w.get("events?project=" + w.project.id)).body.events.length;
  assert.equal(await events(), 0);
  for (const own of [nobody, agent("mine")]) {
    const { code, err } = await ducky(to, event, own);
    assert.equal(code, 0, err);
  }
  assert.equal(await events(), 2);
});

// A service that says the same to everybody, and how many asked.
async function saying(t: TestContext, status: number, body: object) {
  const asked: string[] = [];
  const to = await answering(t, (req, res) => {
    asked.push(req.url!);
    res.writeHead(status).end(JSON.stringify(body));
  });
  return { to, asked };
}

test("join and leave change nothing inside an agent, unless Ducky says that it is not a bot", async (t) => {
  const [no, other, yes] = await Promise.all([
    saying(t, 403, { error: forOwner }),
    saying(t, 200, ["other"]),
    saying(t, 200, {}),
  ]);
  await Promise.all(
    ["join", "leave"].map(async (name) => {
      const home = folder("home");
      const says = (to: Record<string, string>, signs: Signs) =>
        ducky(to, [name], signs, home);
      assert.deepEqual(
        await Promise.all([
          says(no.to, agent("bot")),
          says(other.to, agent("bot")),
          says(silent, agent("bot")),
          says(silent, { agents: [], unclear: true }),
        ]),
        [forOwner, cannotTell, cannotTell, cannotTell].map(refused),
      );
      // Then it is its own check that answers, as in a terminal of the owner.
      const [own, alone] = await Promise.all([
        says(yes.to, agent("mine")),
        says(silent, nobody),
      ]);
      assert.deepEqual(own, alone);
      assert.ok(![forOwner, cannotTell].includes(own.err.trim()));
      assert.deepEqual(readdirSync(home), []);
    }),
  );
  assert.deepEqual(yes.asked, ["/api/command", "/api/command"]);
});

test("dashboard opens nothing for a bot", async (t) => {
  const { to } = await saying(t, 403, { error: forOwner });
  // Nobody can open this port, so a mistake here serves no page.
  const bot = { ...to, DUCKY_PORT: "1" };
  assert.deepEqual(
    await ducky(bot, ["dashboard"], agent("bot")),
    refused(forOwner),
  );
});

test("join and leave never call Ducky without a sign of an agent", async (t) => {
  const { asked, to } = await saying(t, 403, { error: forOwner });
  for (const name of ["join", "leave"]) await ducky(to, [name], nobody);
  assert.deepEqual(asked, []);
});
