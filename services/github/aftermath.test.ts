import "../../testing/setup.ts";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { readAftermath, revertsIn } from "./aftermath.ts";
import {
  branch,
  job,
  minute,
  queued,
  red,
  running,
  sha,
  type Commit,
  type MergedPull,
} from "./health.fixture.ts";

const app = "example/app";
const green = [job("Tests")];
const day = 24 * 60;

const old: Commit = { id: "e1", at: 40 * day, checks: green };

function world(
  t: TestContext,
  {
    commits = [old],
    merged = [],
  }: { commits?: Commit[]; merged?: MergedPull[] },
) {
  t.mock.timers.enable({ apis: ["Date"], now: Date.UTC(2026, 5, 20, 12) });
  const g = branch(commits);
  g.merged = merged;
  const ago = (minutes: number) =>
    new Date(Date.now() - minutes * minute).toISOString();
  return {
    ...{ g, ago },
    // Since so many minutes.
    read: (since = 30 * day, doubted: string[] = []) =>
      readAftermath(g.read, app, ago(since), doubted),
  };
}

// Who took back which pull request.
const backs = ({ reverts }: Awaited<ReturnType<typeof readAftermath>>) =>
  reverts.map((r) => [r.number, r.pull ?? r.commit]);

const said = (id: string) => `Revert "Change"\n\nThis reverts commit ${id}.\n`;

test("Only the whole lines of GitHub and Git say that something was taken back", () => {
  const id = "0123abc";
  assert.deepEqual(revertsIn(`Reverts Example/App#12\r\n\r\nIt broke.`, app), {
    ...{ pulls: [12], commits: [] },
  });
  assert.deepEqual(revertsIn(said(id)), { pulls: [], commits: [id] });
  assert.deepEqual(
    revertsIn(
      `This reverts commit ${sha("a")}, reversing\nchanges made to ${sha("b")}.`,
    ).commits,
    [sha("a")],
  );
  for (const text of [
    `Revert "Change" (#12)`,
    `> This reverts commit ${id}.`,
    "> Reverts example/app#12",
    "Reverts example/other#12",
    "Reverts example/app#12 in part",
    "Reverts example/app#99999999999999999999",
    "Reverts #12",
    "This reverts commit 012345.",
  ])
    assert.deepEqual(revertsIn(text, app), { pulls: [], commits: [] }, text);
});

test("A revert by GitHub marks the pull request that it names, once", async (t) => {
  const { ago, read } = world(t, {
    merged: [
      {
        ...{ number: 3, at: 10, body: "Reverts example/app#1" },
        commits: [{ id: "c", message: said(sha("a")) }],
      },
      // Its title says so, and nothing else.
      { number: 2, at: 20, title: 'Revert "Change" (#1)' },
      {
        ...{ number: 1, at: 30, commits: [{ id: "f" }] },
        merge: { id: "a", message: "Change" },
      },
    ],
  });
  const found = await read();
  assert.deepEqual(found.reverts, [{ number: 1, at: ago(30), pull: 3 }]);
  assert.deepEqual(
    found.merges.map((m) => [m.number, m.at]),
    [
      [3, ago(10)],
      [2, ago(20)],
      [1, ago(30)],
    ],
  );
  assert.deepEqual([found.from, found.to], [ago(30 * day), ago(0)]);
});

test("A revert by Git counts in a merge, in a squash and in a direct push", async (t) => {
  const { read } = world(t, {
    commits: [
      // Without a pull request.
      { id: "e", at: 5, message: said(sha("a").slice(0, 7)) },
      // The one of a pull request is not read twice.
      { id: "d", at: 6, message: said(sha("a")), pull: { number: 4 } },
    ],
    merged: [
      // The list of its commits is cut, so the text of the squash counts.
      {
        ...{ number: 5, at: 6, total: 120, commits: [{ id: "05" }] },
        merge: { id: "50", message: "* Work\n\n" + said(sha("b")) },
      },
      // This list is whole, and does not have what the text says.
      {
        ...{ number: 6, at: 6, commits: [{ id: "06" }] },
        merge: { id: "60", message: said(sha("b")) },
      },
      {
        ...{ number: 4, at: 6 },
        commits: [{ id: "4a", message: said(sha("b")) }],
      },
      { number: 2, at: 20, commits: [{ id: "b" }] },
      { number: 1, at: 30, commits: [{ id: "a" }] },
    ],
  });
  assert.deepEqual(backs(await read()).toSorted(), [
    [1, sha("e")],
    [2, 4],
    [2, 5],
  ]);
});

test("A line that somebody wrote in a merged pull request takes back nothing", async (t) => {
  const { read } = world(t, {
    merged: [
      // Its branch says that it is from the button, but of another one.
      { number: 4, at: 5, body: "Reverts example/app#1", head: "revert-2-a" },
      { number: 3, at: 10, body: "Reverts example/app#1", head: "work" },
      { number: 2, at: 20 },
      { number: 1, at: 30 },
    ],
  });
  assert.deepEqual(backs(await read()), []);
});

test("One text cannot use the points of the hour", async (t) => {
  const many = (count: number, from = 0) =>
    Array.from({ length: count }, (_, i) =>
      said(sha(String(from + i).padStart(6, "0"))),
    ).join("\n");
  const { ago, g, read } = world(t, {
    merged: [
      { number: 2, at: 10, commits: [{ id: "f", message: many(25) }] },
      { number: 1, at: 30, commits: [{ id: "000003" }] },
    ],
  });
  const names = () => g.asked.filter((a) => a === "names").length;
  const all = await read();
  assert.deepEqual([backs(all), all.from], [[[1, 2]], ago(30 * day)]);
  assert.equal(names(), 1);
  // Those that Ducky did not ask about can be missing, so it says so.
  g.merged[0].commits![0].message = many(500);
  const cut = await read();
  assert.deepEqual([backs(cut), cut.from], [[[1, 2]], ago(0)]);
  assert.equal(names(), 2);
  for (let i = 1; i <= 20; i++)
    g.merged.push({
      ...{ number: 10 + i, at: 40 },
      commits: [{ id: "f", message: many(25, i * 1000) }],
    });
  await read();
  assert.equal(names(), 2 + 10);
});

test("A direct revert counts also when it was made long before its push", async (t) => {
  const { read } = world(t, {
    commits: [
      { id: "c", at: 40, message: said(sha("a")) },
      { id: "b", at: 50, pull: { number: 2 }, checks: green },
      { id: "a", at: 60, pull: { number: 1 }, checks: green },
    ],
  });
  assert.deepEqual(backs(await read(20)), [[1, sha("c")]]);
});

test("A revert inside its own pull request takes back nothing", async (t) => {
  const { read } = world(t, {
    merged: [
      {
        ...{ number: 3, at: 10 },
        commits: [
          { id: "3a" },
          { id: "3b", message: said(sha("3a")) },
          // This one goes again, so the first pull request stays.
          { id: "3c", message: said(sha("a")) },
          { id: "3d", message: said(sha("3c")) },
          // This one comes back.
          { id: "3e", message: said(sha("b")) },
          { id: "3f", message: said(sha("3e")) },
          { id: "30", message: said(sha("3f")) },
        ],
      },
      { number: 2, at: 20, commits: [{ id: "b" }] },
      { number: 1, at: 30, commits: [{ id: "a" }] },
    ],
  });
  assert.deepEqual(backs(await read()), [[2, 3]]);
});

test("A revert that is taken back leaves both merges with a problem", async (t) => {
  const { read } = world(t, {
    merged: [
      { number: 3, at: 10, body: "Reverts example/app#2" },
      { number: 2, at: 20, body: "Reverts example/app#1" },
      { number: 1, at: 30 },
    ],
  });
  assert.deepEqual(backs(await read()), [
    [2, 3],
    [1, 2],
  ]);
});

test("Only what came into the default branch takes back, or is taken back", async (t) => {
  const { read } = world(t, {
    merged: [
      { number: 5, at: 5, base: "next", body: "Reverts example/app#1" },
      { number: 4, at: 6, body: "Reverts example/app#2" },
      // GitHub does not have the first one.
      {
        ...{ number: 3, at: 7 },
        ...{ body: "Reverts example/app#1", head: "revert-1-work" },
      },
      { number: 2, at: 20, base: "next" },
      { number: 1, at: 30 },
    ],
  });
  assert.deepEqual(backs(await read()), [[1, 3]]);
});

test("The first pull request that brought a commit is the one that was taken back", async (t) => {
  const { read } = world(t, {
    merged: [
      {
        ...{ number: 4, at: 5 },
        commits: [{ id: "4a", message: said(sha("a")) }],
      },
      { number: 5, at: 8, open: true, commits: [{ id: "a" }] },
      { number: 3, at: 10, commits: [{ id: "a" }] },
      { number: 2, at: 20, commits: [{ id: "a" }] },
      { number: 1, at: 30, base: "next", commits: [{ id: "a" }] },
    ],
  });
  assert.deepEqual(backs(await read()), [[2, 4]]);
});

test("Only the first commit that failed after one that passed broke the branch", async (t) => {
  const { ago, read } = world(t, {
    commits: [
      { id: "f", at: 5, pull: { number: 6 }, checks: green },
      { id: "e", at: 10, pull: { number: 5 }, checks: [red()] },
      { id: "d", at: 15, pull: { number: 4 }, checks: [red()] },
      // CI tested nothing here.
      {
        ...{ id: "c", at: 20, pull: { number: 3 } },
        checks: [job("Tests", "SKIPPED")],
      },
      // A commit of the branch that was merged.
      { id: "9", at: 22, checks: [red()], merged: true },
      { id: "b", at: 25, pull: { number: 2 }, checks: green },
      { id: "a", at: 30, pull: { number: 1 }, checks: [red()] },
    ],
  });
  const found = await read();
  assert.deepEqual(found.breaks, [
    { number: 4, at: ago(15), commit: sha("d") },
  ]);
  assert.equal(found.to, ago(0));
});

test("A CI that did not start, or that was cancelled, breaks nothing", async (t) => {
  const { read } = world(t, {
    commits: [
      {
        id: "d",
        at: 60,
        pull: { number: 4 },
        checks: [red("Tests", { steps: 0 })],
      },
      {
        ...{ id: "c", at: 70, pull: { number: 3 } },
        checks: [job("Tests", "CANCELLED")],
      },
      { id: "b", at: 80, pull: { number: 2 } },
      { id: "a", at: 90, pull: { number: 1 }, checks: green },
    ],
  });
  const found = await read();
  assert.deepEqual([found.breaks, found.to], [[], new Date().toISOString()]);
});

test("A break without a pull request of the default branch marks nothing", async (t) => {
  const { read } = world(t, {
    commits: [
      { id: "d", at: 5, pull: { number: 4, base: "next" }, checks: [red()] },
      { id: "c", at: 10, checks: green },
      { id: "b", at: 15, checks: [red()] },
      { id: "a", at: 20, checks: green },
    ],
  });
  assert.deepEqual((await read()).breaks, []);
});

test("A doubted commit that passed later is known, and one that is gone is not", async (t) => {
  const { g, read } = world(t, {
    commits: [
      { id: "c", at: 5, pull: { number: 3 }, checks: green },
      { id: "b", at: 15, pull: { number: 2 }, checks: green },
      { id: "a", at: 20, pull: { number: 1 }, checks: green },
    ],
  });
  const doubted = [sha("b"), sha("7")];
  assert.deepEqual((await read(30, doubted)).passed, [sha("b")]);
  // It is older than what this read needs.
  assert.deepEqual((await read(1, doubted)).passed, [sha("b")]);
  g.commits[1].checks = [red()];
  assert.deepEqual((await read(1, doubted)).passed, []);
});

test("Nothing after a commit that still runs is decided, for a day", async (t) => {
  const { ago, g, read } = world(t, {
    commits: [
      { id: "d", at: 5, pull: { number: 4 }, checks: [red()] },
      { id: "c", at: 10, pull: { number: 3 }, checks: [running()] },
      { id: "b", at: 15, pull: { number: 2 }, checks: [red()] },
      { id: "a", at: 20, pull: { number: 1 }, checks: green },
    ],
  });
  const first = await read();
  assert.equal(first.to, ago(10));
  assert.deepEqual(
    first.breaks.map((b) => b.number),
    [2],
  );
  for (const commit of g.commits) commit.at += day;
  assert.equal((await read()).to, ago(0));
});

test("A failure after a commit that still runs blames nobody yet", async (t) => {
  const { read } = world(t, {
    commits: [
      { id: "c", at: 5, pull: { number: 3 }, checks: [red()] },
      { id: "b", at: 10, pull: { number: 2 }, checks: [running()] },
      { id: "a", at: 15, pull: { number: 1 }, checks: green },
    ],
  });
  assert.deepEqual((await read()).breaks, []);
});

test("What is older than the start only says if the branch passed before", async (t) => {
  const { ago, read } = world(t, {
    commits: [
      { id: "c", at: 5, pull: { number: 3 }, checks: [red()] },
      // An earlier read has these two.
      { id: "b", at: 15, checks: [running()], message: said(sha("9")) },
      { id: "a", at: 20, pull: { number: 1 }, checks: green },
    ],
    merged: [{ number: 9, at: 40, commits: [{ id: "9" }] }],
  });
  assert.deepEqual(backs(await read()), [[9, sha("b")]]);
  const found = await read(10);
  assert.deepEqual([found.from, found.to], [ago(10), ago(0)]);
  assert.deepEqual(
    found.breaks.map((b) => b.number),
    [3],
  );
});

test("A commit whose checks did not start yet can still break the branch", async (t) => {
  const { ago, g, read } = world(t, {
    commits: [
      { id: "c", at: 1, pull: { number: 3 }, checks: [queued()] },
      { id: "b", at: 2, pull: { number: 2 } },
      { id: "a", at: 20, pull: { number: 1 }, checks: green },
    ],
  });
  assert.equal((await read()).to, ago(2));
  for (const commit of g.commits) commit.at += 60;
  g.commits[0].checks = green;
  assert.equal((await read()).to, ago(0));
});

test("Without an older commit that passed, nobody is blamed", async (t) => {
  const { ago, g, read } = world(t, {
    commits: [
      { id: "d", at: 5, pull: { number: 4 }, checks: [red()] },
      { id: "c", at: 10, pull: { number: 3 }, checks: green },
      { id: "b", at: 15, pull: { number: 2 }, checks: [red()] },
    ],
  });
  // This is the first commit, so nothing is missing.
  assert.equal((await read()).from, ago(30 * day));
  const older = Array.from({ length: 1200 }, (_, i): Commit => ({
    ...{ id: String(i).padStart(4, "0"), at: 20 + i },
    checks: [red()],
  }));
  g.commits.push(...older);
  const found = await read(60);
  assert.deepEqual(
    [found.from, found.breaks.map((b) => b.number)],
    [ago(10), [4]],
  );
  assert.equal(g.asked.filter((a) => a === "line").length, 1 + 10);
  g.commits.splice(0, 2);
  const none = await read(60);
  assert.deepEqual([none.from, none.breaks], [none.to, []]);
  // All of them passed, but there are more in this time.
  for (const commit of g.commits) commit.checks = green;
  assert.equal((await read()).from, ago(20 + 998));
});

test("It goes back past a commit that CI skipped, to the one that passed", async (t) => {
  const { read } = world(t, {
    commits: [
      { id: "c", at: 5, pull: { number: 3 }, checks: [red()] },
      ...Array.from({ length: 150 }, (_, i): Commit => ({
        ...{ id: String(i).padStart(4, "0"), at: 20 + i },
        checks: [job("Tests", "SKIPPED")],
      })),
      { id: "a", at: 200, pull: { number: 1 }, checks: green },
    ],
  });
  assert.deepEqual(
    (await read(10)).breaks.map((b) => b.number),
    [3],
  );
});

test("With more pages than the limit, only the latest ones are sure", async (t) => {
  const { ago, g, read } = world(t, {
    merged: Array.from({ length: 1100 }, (_, i) => ({ number: i + 1, at: i })),
  });
  const found = await read();
  assert.equal(found.merges.length, 1000);
  assert.equal(found.from, ago(999));
  assert.equal(g.asked.filter((a) => a === "merged").length, 20);
  // The first page has all that changed since then.
  g.asked.length = 0;
  assert.equal((await read(10)).from, ago(10));
  assert.equal(g.asked.filter((a) => a === "merged").length, 1);
});

test("The number of questions does not grow with the merges, but for the pages", async (t) => {
  const asked = async (count: number) => {
    const { g, read } = world(t, {
      commits: Array.from({ length: count }, (_, i): Commit => ({
        ...{ id: String(i).padStart(4, "0"), at: i + 1, checks: green },
        pull: { number: i + 1 },
      })),
      merged: Array.from({ length: count }, (_, i) => ({
        ...{ number: i + 1, at: i + 1 },
        body: i === 0 ? "Reverts example/app#9" : "",
      })),
    });
    const found = await read(count + 5);
    assert.deepEqual(backs(found), [[9, 1]]);
    t.mock.timers.reset();
    return Object.fromEntries(
      [...Map.groupBy(g.asked, (a) => a)].map(([a, all]) => [a, all.length]),
    );
  };
  // Pages of 50 pull requests, of 100 commits, and of 20 commits with their checks.
  assert.deepEqual(await asked(40), {
    merged: 1,
    line: 1,
    checks: 2,
    names: 1,
  });
  assert.deepEqual(await asked(100), {
    ...{ merged: 2, line: 1, checks: 5, names: 1 },
  });
});

test("A repository without a commit has nothing, and a failure is no empty answer", async (t) => {
  const { g, read } = world(t, {});
  g.branch = undefined;
  assert.deepEqual((await read()).breaks, []);
  g.down = true;
  await assert.rejects(read());
  await assert.rejects(readAftermath(g.read, "no", "", []), /Invalid/);
});

test("Checks that GitHub cut are a failure, not a good result", async (t) => {
  const { g, read } = world(t, {
    commits: [
      { id: "b", at: 5, pull: { number: 2 }, checks: [red()] },
      { id: "a", at: 10, checks: green },
    ],
  });
  g.more = 1;
  await assert.rejects(read(), /Incomplete checks/);
  // GitHub counts all of them in the state of the commit.
  g.commits[0].checks = green;
  assert.deepEqual((await read()).breaks, []);
});

test("Commits with too many checks for one query are read in smaller ones", async (t) => {
  const { ago, g } = world(t, {
    commits: [
      { id: "d", at: 5, pull: { number: 4 }, checks: green },
      { id: "c", at: 10, pull: { number: 3 }, checks: [red()] },
      { id: "b", at: 15, pull: { number: 2 }, checks: green },
      { id: "a", at: 20, pull: { number: 1 }, checks: green },
    ],
  });
  // GitHub ends each query for more checks than this.
  const readWith = async (most: number, text = "gh: HTTP 502") => {
    const sizes: number[] = [];
    const answer = readAftermath(
      async (...command) => {
        const size = command[1].join(" ").split("contexts(").length - 1;
        if (size) sizes.push(size);
        if (size > most) throw Object.assign(Error("gh"), { stderr: text });
        return g.read(...command);
      },
      app,
      ago(30 * day),
      [],
    );
    const breaks = await answer.then(
      (found) => found.breaks.map((b) => b.number),
      () => "failed",
    );
    return { breaks, sizes };
  };
  assert.deepEqual(await readWith(4), { breaks: [3], sizes: [4] });
  assert.deepEqual(await readWith(1), {
    ...{ breaks: [3], sizes: [4, 2, 1, 1, 2, 1, 1] },
  });
  // GitHub is down, and another failure is no question of the size.
  assert.deepEqual(await readWith(0), { breaks: "failed", sizes: [4, 2, 1] });
  assert.deepEqual(await readWith(1, "gh: HTTP 401"), {
    ...{ breaks: "failed", sizes: [4] },
  });
});
