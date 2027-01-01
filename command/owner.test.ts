import "../testing/setup.ts";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { readdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { type AddressInfo } from "node:net";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { pathToFileURL } from "node:url";
import { world } from "../server/workflows.fixture.ts";
import { cannotTell, forOwner, type Signs } from "../shared/caller.ts";
import { folder } from "../testing/folder.ts";

// The commands that are only for the owner, with the agent that each test names.

async function ducky(
  address: string,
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
    env: { PATH: process.env.PATH, DUCKY_ADDRESS: address, HOME },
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

test("pair and event are refused to a bot, and work for the owner", async (t) => {
  const w = await world(t);
  const { requestId } = await w.launch();
  const bot = agent(w.agent(requestId));
  const { origin } = w.page();
  const event = ["event", "--project", w.project.name, "try.one"];
  const answers = await Promise.all([
    ducky(origin, ["pair", "run"], bot),
    ducky(origin, event, bot),
    ducky(origin, event, { agents: [], unclear: true }),
  ]);
  assert.deepEqual(answers, [forOwner, forOwner, cannotTell].map(refused));
  const events = async () =>
    (await w.get("events?project=" + w.project.id)).body.events.length;
  assert.equal(await events(), 0);
  for (const own of [nobody, agent("mine")]) {
    const { code, err } = await ducky(origin, event, own);
    assert.equal(code, 0, err);
  }
  assert.equal(await events(), 2);
});

// A service that says the same to everybody, and how many asked.
async function saying(t: TestContext, status: number, body: object) {
  const asked: string[] = [];
  const server = createServer((req, res) => {
    asked.push(req.url!);
    res.writeHead(status).end(JSON.stringify(body));
  }).listen(0, "127.0.0.1");
  t.after(() => server.close());
  await once(server, "listening");
  const { port } = server.address() as AddressInfo;
  return { address: "http://127.0.0.1:" + port, asked };
}

test("join and leave change nothing inside an agent, unless Ducky says that it is not a bot", async (t) => {
  const [no, other, yes] = await Promise.all([
    saying(t, 403, { error: forOwner }),
    saying(t, 200, { other: 1 }),
    saying(t, 200, { csrf: "token" }),
  ]);
  await Promise.all(
    ["join", "leave"].map(async (name) => {
      const home = folder("home");
      const says = (address: string, signs: Signs) =>
        ducky(address, [name], signs, home);
      const silent = "http://127.0.0.1:1";
      assert.deepEqual(
        await Promise.all([
          says(no.address, agent("bot")),
          says(other.address, agent("bot")),
          says(silent, agent("bot")),
          says(silent, { agents: [], unclear: true }),
        ]),
        [forOwner, cannotTell, cannotTell, cannotTell].map(refused),
      );
      // Then it is its own check that answers, as in a terminal of the owner.
      const [own, alone] = await Promise.all([
        says(yes.address, agent("mine")),
        says(silent, nobody),
      ]);
      assert.deepEqual(own, alone);
      assert.ok(![forOwner, cannotTell].includes(own.err.trim()));
      assert.deepEqual(readdirSync(home), []);
    }),
  );
  assert.deepEqual(yes.asked, ["/api/command", "/api/command"]);
});

test("join and leave never call Ducky without a sign of an agent", async (t) => {
  const { address, asked } = await saying(t, 403, { error: forOwner });
  for (const name of ["join", "leave"]) await ducky(address, [name], nobody);
  assert.deepEqual(asked, []);
});
