import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { type Health } from "../shared/schema/health.ts";
import { type PR } from "../shared/schema/pulls.ts";
import { type Snapshot } from "../shared/schema/snapshot.ts";
import { compare, type Seen } from "./activity.ts";
import { noNews, openNews, type OpenNews } from "./open-news.ts";

const project = {
  ...{ id: "app", name: "App", repository: "Example/App", sourceId: "app" },
  ...{ workspaceId: "app", workspaceName: "app" },
  tasks: { tracker: "github" as const },
} as NonNullable<Snapshot["projects"]>[number];
const work: Snapshot = { agents: [], prs: [], tasks: [], errors: {} };
const pr = {
  ...{ id: "1", number: 1, title: "Rename the tabs", mine: true },
  url: "https://github.com/Example/App/pull/1",
} as unknown as PR;
const main = (state: Health["state"]): Health => ({
  ...{ repository: "Example/App", branch: "main", commit: "c".repeat(40) },
  url: "https://github.com/Example/App/commit/c/checks",
  ...{ readAt: "2026-03-01T00:00:00.000Z", state },
});
const broken = main({
  kind: "broken",
  checks: [{ name: "Tests" }],
  since: {
    ...{ commit: "b".repeat(40), at: "2026-03-01T00:00:00.000Z", number: 1 },
    ...{ title: "Rename the tabs", mine: true },
    url: pr.url,
  },
});
const page = (more: Partial<OpenNews>): OpenNews => ({
  ...noNews(),
  projects: [project],
  ...more,
});

// Plays refreshes and returns what each one reported, and what was asked of GitHub.
async function play(pages: OpenNews[]) {
  let seen: Seen | undefined;
  const asked: string[] = [];
  const reports: string[][] = [];
  for (const open of pages) {
    const result = await compare(
      seen,
      work,
      async (url) => (asked.push(url), "MERGED" as const),
      [],
      { open, merged: [] },
    );
    seen = result.seen;
    reports.push(result.found.map((f) => f.kind));
  }
  return { reports, asked };
}

test("A branch that breaks while its page is open is told once, and not again", async () => {
  const passed = page({ health: [main({ kind: "passed" })] });
  const red = page({ health: [broken] });
  const { reports } = await play([passed, red, noNews(), red]);
  assert.deepEqual(reports, [[], ["main-broken"], [], []]);
});

test("A branch that broke while its page was closed is no news", async () => {
  const passed = page({ health: [main({ kind: "passed" })] });
  const { reports } = await play([
    passed,
    noNews(),
    page({ health: [broken] }),
  ]);
  assert.deepEqual(reports, [[], [], []]);
});

test("GitHub is asked about a gone pull request only while its project is open", async () => {
  const open = await play([page({ prs: [pr] }), page({})]);
  assert.deepEqual(open.asked, [pr.url]);
  const closed = await play([page({ prs: [pr] }), noNews()]);
  assert.deepEqual(closed.asked, []);
});

test("Only what was read after the page opened is news", () => {
  const at = (ms: number) => {
    const readAt = new Date(ms).toISOString();
    const uses = [{ role: "code", id: "github", readAt }];
    return {
      ...work,
      projects: [{ ...project, uses } as typeof project],
      prs: [pr, { ...pr, number: 2, mine: false }],
    } satisfies Snapshot;
  };
  const since = Date.parse(broken.readAt);
  const news = (ms: number) =>
    openNews([{ projectId: "app", since, answer: at(ms) }]);
  assert.deepEqual(news(since - 1).prs, []);
  assert.deepEqual(news(since).prs, [pr]);
});

test("A branch that a merge finds red is told without a page", async () => {
  const look = (seen: Seen | undefined, merged: Health[]) =>
    compare(seen, work, async () => "OPEN", [], { open: noNews(), merged });
  const first = await look(undefined, []);
  const red = await look(first.seen, [broken]);
  assert.deepEqual(
    red.found.map((f) => f.kind),
    ["main-broken"],
  );
  const after = await look(red.seen, []);
  assert.deepEqual((await look(after.seen, [broken])).found, []);
});
