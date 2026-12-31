import "../../testing/setup.ts";
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { test, type TestContext } from "node:test";
import { type SavedComputer } from "../../shared/schema/computers.ts";
import { orcaThere, runtimeId } from "../../services/orca/there.fixture.ts";
import github from "../../services/github/server.ts";
import { orcaElsewhere } from "../../services/orca/server.ts";
import paseo from "../../services/paseo/server.ts";
import { type Adapter } from "../sources/roles.ts";
import { createChecks } from "./check.ts";
import { computersWith, linux, pretend } from "./pretend.fixture.ts";
import { ComputerSlow } from "./away.ts";
import { type Reason } from "./ssh.ts";

const orcaCommand = "/opt/Orca/resources/bin/orca-ide";

const tooLong = (how: object) => () => {
  throw Object.assign(Error("Command failed"), how);
};

// One of them is late, and the other one is not there.
function signsInLate({ there }: ReturnType<typeof world>) {
  there.programs.claude = tooLong(stopped);
  delete there.programs.codex;
}

function world(t: TestContext, saved: SavedComputer = linux) {
  const there = pretend(saved);
  there.ready();
  there.programs.gh = () => "";
  there.programs.paseo = () => ({ serverId: "one", home: "~/.paseo" });
  const computers = computersWith(there);
  t.after(() => computers.close());
  const asked: string[][] = [];
  // Outside the home folder, which a test removes.
  const own = orcaThere(there, orcaCommand);
  const tool = {
    ...{ reachable: true, pairings: [] as object[] },
    status: () => {},
  };
  const checks = createChecks(
    computers,
    new Map<string, Pick<Adapter, "elsewhere">>([
      ["github", github],
      ["paseo", paseo],
      [
        "orca",
        {
          elsewhere: orcaElsewhere(async (args, environment) => {
            asked.push([...args, environment ?? "local"]);
            tool.status();
            return args[0] === "environment"
              ? { environments: tool.pairings }
              : { runtime: { reachable: tool.reachable, runtimeId } };
          }),
        },
      ],
    ]),
  );
  return {
    ...{ asked, checks, computers, own, there, tool },
    // The names of what failed, with their help.
    async failed() {
      const items = (await checks.check(saved.id))!;
      return items.filter((i) => !i.ok);
    },
  };
}

test("a computer that is ready passes each check, in the order of the owner", async (t) => {
  const { asked, checks } = world(t);
  const items = (await checks.check(linux.id))!;
  const names = "SSH,Python 3,Paseo,Orca,Git,GitHub,Agent tools,Files";
  assert.equal(items.map((i) => i.what).join(), names);
  assert.ok(items.every((i) => i.ok && !i.help));
  assert.deepEqual(asked, [["status", "pairing"]]);
  assert.deepEqual(await checks.last(linux.id), items);
});

const breaks: Record<
  string,
  { by(w: ReturnType<typeof world>): void; says: RegExp }
> = {
  Paseo: {
    by: (w) => delete w.there.programs.paseo,
    says: /Start its daemon there/,
  },
  Orca: { by: (w) => (w.tool.reachable = false), says: /pairing/ },
  Git: { by: (w) => delete w.there.programs.git, says: /Git is missing/ },
  GitHub: { by: (w) => delete w.there.programs.gh, says: /gh auth login/ },
  "Agent tools": {
    by: (w) => (w.there.programs.claude = () => ({ loggedIn: false })),
    says: /sign in to it/,
  },
  Files: {
    by: (w) => rmSync(w.there.path(w.there.there.home), { recursive: true }),
    says: /home folder/,
  },
};

for (const [what, { by, says }] of Object.entries(breaks))
  test(`${what} can fail alone, and its text says what to do`, async (t) => {
    const w = world(t);
    by(w);
    const [item, ...others] = await w.failed();
    assert.deepEqual([item?.what, others], [what, []]);
    assert.match(item.help!, says);
    assert.match(item.help!, /The Linux computer/);
  });

test("An Orca without its command there says so, before a start needs its accounts", async (t) => {
  const w = world(t);
  const says = /^Ducky did not find the command of this Orca on The Linux/;
  w.own.runtimeId = "another-orca";
  assert.match((await w.failed())[0].help!, says);
  w.own.runtimeId = runtimeId;
  assert.deepEqual(await w.failed(), []);
  rmSync(w.there.path(orcaCommand));
  const [item, ...others] = await w.failed();
  assert.deepEqual([item.what, others], ["Orca", []]);
  assert.match(item.help!, says);
  const start = { code: false, tool: "orca" } as const;
  assert.match((await w.checks.problem(linux.id, start))!, says);
  assert.equal(
    await w.checks.problem(linux.id, { ...start, tool: "paseo" }),
    undefined,
  );
});

// How a command ends at its own limit. The second one caught the signal.
const stopped = { killed: true, signal: "SIGTERM", code: null };
const caught = { killed: true, code: 143 };

for (const [what, by] of [
  ["Paseo", (w) => (w.there.programs.paseo = tooLong(stopped))],
  ["Paseo", (w) => (w.there.programs.paseo = tooLong(caught))],
  ["Orca", (w) => (w.tool.status = tooLong(stopped))],
  ["Agent tools", signsInLate],
] as [string, (w: ReturnType<typeof world>) => unknown][])
  test(`${what} was too slow, which says nothing about what is missing`, async (t) => {
    const w = world(t);
    by(w);
    const late = `${what} on The Linux computer was too slow. Check again.`;
    assert.deepEqual(
      (await w.failed()).map((i) => [i.what, i.help]),
      [[what, late]],
    );
  });

test("a question at the limit of the connection is slow too, and not a silent computer", async (t) => {
  const w = world(t);
  w.there.programs.gh = () => {
    throw new ComputerSlow(linux.id);
  };
  assert.deepEqual(await w.failed(), [
    {
      ...{ what: "SSH", ok: false },
      help: "The Linux computer was too slow. Check again.",
    },
  ]);
});

for (const [what, reason, says] of [
  ["SSH", "host-key", /Connect to it once in Terminal/],
  ["SSH", "sign-in", /without a password/],
  ["SSH", "silent", /does not answer/],
  ["Python 3", "python", /has no Python 3/],
] as [string, Reason, RegExp][])
  test(`${reason} fails as ${what}, and nothing else is asked`, async (t) => {
    const w = world(t);
    w.there.state.reason = reason;
    w.there.become(reason === "python" ? "missing" : "away");
    w.there.state.asked.length = 0;
    const [item, ...others] = await w.failed();
    assert.deepEqual([item.what, others], [what, []]);
    assert.match(item.help!, says);
    assert.deepEqual([w.there.state.asked, w.asked], [[], []]);
  });

test("a tool that is off is not checked, and a computer that is off is not asked", async (t) => {
  const { checks, asked, computers } = world(t, { ...linux, orca: undefined });
  const items = (await checks.check(linux.id))!;
  assert.ok(!items.some((i) => i.what === "Orca"));
  assert.deepEqual(asked, []);
  computers.change((all) => all.map((c) => ({ ...c, on: false })));
  assert.equal(await checks.check(linux.id), undefined);
});

test("the first start of each connection waits for the checks, and the next ones do not", async (t) => {
  const { asked, checks, there, tool } = world(t);
  const start = { code: true, tool: "orca" } as const;
  const problem = () => checks.problem(linux.id, start);
  assert.equal(await problem(), undefined);
  assert.equal(await problem(), undefined);
  assert.equal(asked.length, 1);
  assert.equal(await checks.problem(undefined, start), undefined);
  tool.reachable = false;
  assert.equal(await problem(), undefined);
  there.become("away");
  // It has its own words everywhere.
  assert.equal(await problem(), undefined);
  there.state.since = "2020-01-01T00:00:00.000Z";
  there.state.kind = "ready";
  assert.match((await problem())!, /Orca/);
  // Only the work that needs it waits.
  assert.equal(
    await checks.problem(linux.id, { code: true, tool: "paseo" }),
    undefined,
  );
  tool.reachable = true;
  assert.equal(await problem(), undefined);
  delete there.programs.gh;
  there.state.since = "2021-01-01T00:00:00.000Z";
  assert.match((await problem())!, /GitHub|gh/);
  assert.equal(
    await checks.problem(linux.id, { ...start, code: false }),
    undefined,
  );
});

test("only the pairings that have no computer yet are offered", async (t) => {
  const { checks, tool } = world(t);
  tool.pairings = [
    { id: "pairing", name: "One", endpoints: [] },
    { id: "other", name: "Two" },
  ];
  assert.deepEqual(await checks.pairings(), {
    pairings: [{ id: "other", name: "Two" }],
    problem: undefined,
  });
  tool.pairings = [{}];
  const { pairings, problem } = await checks.pairings();
  assert.deepEqual(pairings, []);
  assert.match(problem!, /that Orca knows/);
});
