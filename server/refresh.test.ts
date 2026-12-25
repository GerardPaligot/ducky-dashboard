import { checkout } from "./fixture.ts";
import { fixture, serve } from "./worktrees.fixture.ts";
import { fakeServices } from "./services.fixture.ts";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import {
  chmodSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setImmediate } from "node:timers/promises";
import { type Snapshot } from "../shared/schema/snapshot.ts";
import { keepInventories, type Inventory } from "./orchestrators/index.ts";
import { createPaseo } from "./orchestrators/paseo.ts";
import { createChanges, share } from "./refresh.ts";
import { createDucky } from "./server.ts";
import { createSources } from "./sources/index.ts";
import { type Read } from "./sources/run.ts";

// An answer that comes when the test says so.
function held<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

// A refresh that ends when the test says so.
function refreshes(kept = true) {
  const ends: ((value: string) => void)[] = [];
  const fails: ((error: Error) => void)[] = [];
  const changes = createChanges();
  const shared = share(
    () =>
      new Promise<string>((resolve, reject) => {
        ends.push(resolve);
        fails.push(reject);
      }),
    changes,
    { kept },
  );
  return { ends, fails, changes, shared };
}

const clock = (t: TestContext) =>
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 1_000_000 });

test("Pages, phones and the check of each minute share one refresh", async (t) => {
  clock(t);
  const { ends, shared } = refreshes();
  const asked = [shared.show(), shared.show(), shared.recent()] as const;
  assert.equal(ends.length, 1);
  ends[0]("first");
  const [page, phone, check] = await Promise.all(asked);
  assert.deepEqual([page.value, phone.value, check], Array(3).fill("first"));
  assert.equal(await shared.recent(), "first");
  assert.equal(ends.length, 1);
  shared.close();
});

test("A page gets the last result at once while a new refresh runs", async (t) => {
  clock(t);
  const { ends, shared } = refreshes();
  const first = shared.show();
  ends[0]("first");
  await first;
  await setImmediate();
  t.mock.timers.tick(20_000);
  assert.equal(ends.length, 2);
  assert.deepEqual(await shared.show(), {
    value: "first",
    age: 20_000,
    running: true,
  });
  ends[1]("second");
  await setImmediate();
  assert.equal((await shared.show()).value, "second");
  shared.close();
});

test("A new refresh starts within 15 seconds, and only while a page asks", async (t) => {
  clock(t);
  const { ends, shared } = refreshes();
  const first = shared.show();
  ends[0]("1");
  await first;
  // Pages ask each 15 seconds. Then the last one closes.
  for (let i = 1; i < 5; i++) {
    await setImmediate();
    t.mock.timers.tick(15_000);
    assert.equal(ends.length, i + 1);
    await shared.show();
    ends[i](String(i + 1));
  }
  for (let i = 0; i < 20; i++) {
    await setImmediate();
    t.mock.timers.tick(15_000);
    ends.at(-1)!("later");
  }
  const { length } = ends;
  assert.ok(length <= 8, `${length} refreshes`);
  await setImmediate();
  t.mock.timers.tick(600_000);
  assert.equal(ends.length, length);
  shared.close();
});

test("A refresh that started before a change is not used after it", async (t) => {
  clock(t);
  const { ends, changes, shared } = refreshes();
  const before = shared.show();
  changes.add();
  const after = shared.show();
  assert.equal(ends.length, 2);
  ends[1]("with the change");
  assert.equal((await after).value, "with the change");
  // The older one ends last.
  ends[0]("without");
  await before;
  await setImmediate();
  assert.equal((await shared.show()).value, "with the change");
  changes.add();
  const next = shared.show();
  assert.equal(ends.length, 3);
  ends[2]("with both");
  assert.equal((await next).value, "with both");
  shared.close();
});

test("A refresh that fails keeps the last result, and is tried again", async (t) => {
  clock(t);
  const { ends, fails, shared } = refreshes();
  const first = shared.show();
  ends[0]("first");
  await first;
  await setImmediate();
  t.mock.timers.tick(15_000);
  fails[1](Error("failed"));
  await setImmediate();
  // A page that asks often does not start more of them.
  for (let i = 0; i < 5; i++) {
    t.mock.timers.tick(1500);
    const { value, running } = await shared.show();
    assert.deepEqual([value, running, ends.length], ["first", false, 2]);
  }
  t.mock.timers.tick(7500);
  assert.equal(ends.length, 3);
  shared.close();
});

test("A refresh that started earlier never replaces a newer one", async (t) => {
  clock(t);
  const { ends, shared } = refreshes();
  const page = shared.show();
  const check = shared.next();
  ends[1]("newer");
  assert.equal(await check, "newer");
  ends[0]("older");
  await page;
  await setImmediate();
  assert.equal((await shared.show()).value, "newer");
  shared.close();
});

test("Two views that read the agents at once each get their own answer", async () => {
  const answers: ReturnType<typeof held<Inventory>>[] = [];
  const [tool] = keepInventories([
    {
      ...createPaseo(async () => []),
      inventory() {
        const answer = held<Inventory>();
        answers.push(answer);
        return answer.promise;
      },
    },
  ]);
  const inventory = (name: string): Inventory => ({
    projects: [],
    workspaces: [],
    agents: [],
    busy: [name],
  });
  const problems: unknown[] = [];
  const read = () => tool.inventory((error) => problems.push(error));
  const first = read();
  answers[0].resolve(inventory("before"));
  await first;
  const both = [read(), read()];
  answers[1].resolve(inventory("after"));
  answers[2].resolve(inventory("after"));
  for (const answer of await Promise.all(both))
    assert.deepEqual(answer, inventory("after"));
  // Two that fail together are one try, and neither is sure.
  const down = [read(), read()];
  answers[3].reject(Error("down"));
  answers[4].reject(Error("down"));
  for (const answer of await Promise.all(down))
    assert.deepEqual(answer, { ...inventory("after"), older: true });
  assert.equal(problems.length, 0);
  const again = read();
  answers[5].reject(Error("down"));
  await again;
  assert.equal(problems.length, 1);
});

// Agents of merged pull requests, with the real reads behind a fake gh and Asana.
async function world(
  t: TestContext,
  agents: number,
  { shared = false, followed }: { shared?: boolean; followed?: string } = {},
) {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const f = fixture(followed);
  const add = (count: number) =>
    f.paseo.agents.push(
      ...Array.from({ length: count }, (_, i) => {
        const number = 100 + f.paseo.agents.length + i;
        return f.paseoAgent("agent-" + number, {
          name: `Review PR #${number}`,
        });
      }),
    );
  add(agents);
  const commands: string[] = [];
  let listings = 0;
  const run: Read = async (command, args) => {
    if (command === "git") return "https://github.com/example/app.git";
    const text = args.join(" ");
    commands.push(command + " " + text);
    if (command === "uv")
      return { type: args.includes("ANR") ? "ANR" : "CRASH", issues: [] };
    if (command !== "gh")
      return {
        data: args.includes("workspaces")
          ? [{ gid: "1", name: "example" }]
          : [],
      };
    if (text.includes("graphql")) {
      const parts = [
        ...text.matchAll(/(p\d+): pullRequests?\((\w+): ([^),]+)/g),
      ];
      return {
        data: {
          repository: Object.fromEntries(
            parts.map(([, name, by, value]) => [
              name,
              by === "number"
                ? {
                    number: Number(value),
                    url: "https://github.com/example/app/pull/" + value,
                    state: "MERGED",
                    closedAt: "2026-01-01T00:00:00Z",
                    isCrossRepository: false,
                  }
                : { nodes: [] },
            ]),
          ),
        },
      };
    }
    return args[0] === "api" ? { login: "owner" } : [];
  };
  const sources = createSources(run);
  const { local, observe } = createDucky({
    ...fakeServices,
    ...sources,
    shared,
    orchestrators: [
      createPaseo((args) => {
        if (args[0] === "ls") listings++;
        return f.paseo.run(args);
      }),
    ],
  });
  local.listen(0, "127.0.0.1");
  t.after(() => local.close());
  await once(local, "listening");
  const address = local.address();
  assert.ok(address && typeof address === "object");
  const base = "http://127.0.0.1:" + address.port;
  const read = (route: string) => fetch(base + "/api/" + route);
  const get = async (route = "snapshot"): Promise<Snapshot> =>
    (await read(route)).json();
  const { csrf } = await get();
  const post = (route: string, body: unknown) =>
    fetch(base + "/api/" + route, {
      method: "POST",
      headers: {
        origin: base,
        "content-type": "application/json",
        "x-ducky-token": csrf!,
      },
      body: JSON.stringify(body),
    });
  assert.equal(
    (await post("selection", { ids: [f.root], listed: [f.root] })).status,
    200,
  );
  return {
    f,
    add,
    read,
    get,
    post,
    observe,
    arrived: sources.arrived,
    commands,
    listings: () => listings,
  };
}

// Writes each Git command that Ducky starts to a file.
function watchGit(t: TestContext) {
  const folder = mkdtempSync(join(tmpdir(), "ducky-git-"));
  const log = join(folder, "log");
  const real = execFileSync("which", ["git"], { encoding: "utf8" }).trim();
  writeFileSync(log, "");
  writeFileSync(
    join(folder, "git"),
    `#!/bin/sh\necho "$PWD $*" >> "${log}"\nexec "${realpathSync(real)}" "$@"\n`,
  );
  chmodSync(join(folder, "git"), 0o755);
  const { PATH } = process.env;
  process.env.PATH = folder + ":" + PATH;
  t.after(() => (process.env.PATH = PATH));
  return () => {
    const lines = readFileSync(log, "utf8").split("\n").filter(Boolean);
    writeFileSync(log, "");
    return lines;
  };
}

test("A refresh where nothing changed asks GitHub and Asana nothing, and more agents on merged pull requests start no more commands", async (t) => {
  const git = watchGit(t);
  const s = await world(t, 4, { followed: checkout });
  const asksAgents = () => s.commands.some((c) => c.includes(": pullRequest("));
  // How many programs a refresh starts when nothing changed since the last one.
  async function unchanged(agents: number) {
    s.commands.length = 0;
    await s.get();
    await s.arrived();
    assert.ok(asksAgents(), s.commands.join("\n"));
    await s.get();
    s.commands.length = 0;
    git();
    const { agents: list, errors } = await s.get();
    assert.deepEqual([list.length, errors], [agents, {}]);
    assert.deepEqual(s.commands, []);
    return git().length;
  }
  const four = await unchanged(4);
  s.add(4);
  assert.equal(await unchanged(8), four);
  // The lists expired a minute later, and the merged pull requests did not.
  t.mock.timers.tick(61_000);
  await s.get();
  await s.arrived();
  assert.ok(s.commands.length > 0);
  assert.ok(!asksAgents());
});

test("One refresh asks Git each question once", async (t) => {
  const git = watchGit(t);
  const s = await world(t, 2);
  await s.get();
  git();
  await s.get();
  const asked = git();
  assert.ok(asked.length);
  assert.deepEqual(asked, [...new Set(asked)]);
});

test("An address without a project starts one refresh", async (t) => {
  const s = await world(t, 2, { shared: true });
  await s.get();
  const before = s.listings();
  const answer = await s.get("projects/" + crypto.randomUUID());
  assert.ok("error" in answer);
  assert.equal(s.listings() - before, 1);
});

test("Three requests at once and the check of each minute start the commands once", async (t) => {
  const s = await world(t, 2, { shared: true });
  await s.get();
  await s.arrived();
  await s.post("selection", { ids: [s.f.root], listed: [s.f.root] });
  const before = s.listings();
  const answers = await Promise.all([s.get(), s.get(), s.get(), s.observe()]);
  // The answer to the change lists the agents too.
  assert.equal(s.listings() - before, 1);
  assert.deepEqual(answers[0]?.agents, answers[1]?.agents);
  assert.equal(answers[0]?.refresh?.running, false);
});

test("The next answer after a change includes it", async (t) => {
  const s = await world(t, 2, { shared: true });
  assert.equal((await s.get()).agents.length, 2);
  s.f.paseo.agents.push(s.f.paseoAgent("more"));
  // Nothing says that something changed, so the last result is still good.
  assert.equal((await s.get()).agents.length, 2);
  assert.equal((await s.get("snapshot?now")).agents.length, 3);
  await s.post("selection", { ids: [], listed: [s.f.root] });
  assert.equal((await s.get()).agents.length, 0);
});

test("A merge that fails, or finds the pull request changed, drops the kept result", async (t) => {
  const s = await world(t, 2, { shared: true });
  const url = "https://github.com/example/app/pull/7";
  const requests = [
    () =>
      s.post("merge", {
        url,
        head: "a".repeat(40),
        base: "main",
        method: "squash",
      }),
    () => s.read("merge?url=" + encodeURIComponent(url)),
  ];
  for (const [i, request] of requests.entries()) {
    assert.equal((await s.get()).agents.length, 2 + i);
    s.f.paseo.agents.push(s.f.paseoAgent("more-" + i));
    assert.equal((await s.get()).agents.length, 2 + i);
    assert.equal((await request()).status, 502);
    assert.equal((await s.get()).agents.length, 3 + i);
  }
});

test("A worktree is examined again only after activity, a commit, a fetch or a minute", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const git = watchGit(t);
  const f = fixture();
  f.paseo.agents.push(f.paseoAgent("author", { labels: { asana: "42" } }));
  const s = await serve(t, f);
  const examined = async () => {
    git();
    await s.get("snapshot");
    const lines = git().filter((line) => line.startsWith(f.tree + " "));
    return {
      files: lines.some((line) => / status /.test(line)),
      commits: lines.some((line) => / (rev-list|cherry|log) /.test(line)),
    };
  };
  await examined();
  const nothing = { files: false, commits: false };
  assert.deepEqual(await examined(), nothing);
  const author = f.paseo.agents[0] as { updatedAt: string };
  author.updatedAt = new Date().toISOString();
  assert.deepEqual(await examined(), { files: true, commits: false });
  f.commit();
  assert.deepEqual(await examined(), { files: true, commits: true });
  // A fetch or a push.
  f.git(f.tree, "update-ref", "refs/remotes/origin/topic", "HEAD");
  assert.deepEqual(await examined(), { files: true, commits: true });
  assert.deepEqual(await examined(), nothing);
  t.mock.timers.tick(60_000);
  assert.deepEqual(await examined(), { files: true, commits: false });
});
