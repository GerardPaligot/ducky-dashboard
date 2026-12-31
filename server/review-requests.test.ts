import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import "../shared/services.ts";
import { type PR } from "../shared/schema/pulls.ts";
import { type Snapshot } from "../shared/schema/snapshot.ts";
import { readReviewRequests } from "../services/github/review-requests.ts";
import { compare } from "./activity.ts";
import { noNews } from "./open-news.ts";
import { createReviewRequests, withReviews } from "./review-requests.ts";

const pr = (repository: string, number: number): PR => ({
  ...{ number, title: "Change " + number, branch: "topic" },
  url: `https://github.com/${repository}/pull/${number}`,
  ...{ review: "requested", reviewRequestedFromMe: true, mine: false },
});
const project = (repository: string, pausedAt?: string) =>
  ({ repository, services: { code: { repository, pausedAt } } }) as never;

function world(t: { mock: { timers: { enable: Function; tick: Function } } }) {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const state = {
    level: "normal" as "normal" | "saving" | "reserve",
    prs: [pr("Example/App", 1), pr("Example/Other", 2), pr("Example/Rest", 3)],
    fails: false,
    asked: 0,
  };
  const reviews = createReviewRequests(
    {
      limits: { level: () => state.level } as never,
      async readReviewRequests() {
        state.asked++;
        if (state.fails) throw Error("GitHub does not answer.");
        return { prs: state.prs, more: false };
      },
    },
    {
      all: () => [
        project("Example/App"),
        project("Example/Rest", "2026-01-01T00:00:00.000Z"),
      ],
    },
  );
  const after = async (seconds: number) => {
    t.mock.timers.tick(seconds * 1000);
    await reviews.tick();
    return state.asked;
  };
  return { state, reviews, after };
}
const numbers = (prs: PR[] = []) => prs.map((p) => p.number);

test("Only repositories in Ducky whose code is not paused are kept", async (t) => {
  const { reviews, after } = world(t);
  assert.equal(reviews.current().prs, undefined);
  await after(0);
  assert.deepEqual(numbers(reviews.current().prs), [1]);
});

test("A failed request keeps the last list, and a complete one removes", async (t) => {
  const { state, reviews, after } = world(t);
  await after(0);
  const { readAt } = reviews.current().state!;
  state.fails = true;
  await after(60);
  assert.deepEqual(numbers(reviews.current().prs), [1]);
  assert.deepEqual(reviews.current().state, {
    ...{ readAt, problem: "GitHub does not answer." },
  });
  state.fails = false;
  // The owner gave the review.
  state.prs = [];
  await after(60);
  assert.deepEqual(reviews.current().prs, []);
  assert.equal(reviews.current().state!.problem, undefined);
});

test("It asks each minute, half as often while saving, and never in reserve", async (t) => {
  const { state, after } = world(t);
  assert.equal(await after(0), 1);
  assert.equal(await after(30), 1);
  assert.equal(await after(30), 2);
  state.level = "saving";
  assert.equal(await after(60), 2);
  assert.equal(await after(60), 3);
  state.level = "reserve";
  assert.equal(await after(600), 3);
});

test("One request says the reviews of all repositories", async () => {
  const asked: string[][] = [];
  const found = await readReviewRequests(async (_, args) => {
    asked.push(args);
    const node = { number: 1, title: "Change", headRefName: "topic" };
    const url = "https://github.com/Example/App/pull/1";
    const flags = { isDraft: false, isCrossRepository: false };
    const updatedAt = "2026-01-01T00:00:00Z";
    return {
      data: {
        search: {
          pageInfo: { hasNextPage: true },
          nodes: [{ ...node, ...flags, url, updatedAt }],
        },
      },
    };
  });
  assert.equal(asked.length, 1);
  assert.equal(found.more, true);
  assert.deepEqual(numbers(found.prs), [1]);
});

test("A review that the lists already have shows once, and is marked", () => {
  const listed = { ...pr("Example/App", 1), reviewRequestedFromMe: false };
  const merged = withReviews(
    [listed],
    [pr("Example/App", 1), pr("Example/App", 2)],
  );
  assert.deepEqual(numbers(merged.prs), [1, 2]);
  assert.equal(merged.prs[0].reviewRequestedFromMe, true);
  assert.deepEqual([...merged.added], [pr("Example/App", 2).url]);
});

test("A review that is gone goes away without another request, also after a restart", async () => {
  const review = pr("Example/App", 2);
  const data = (prs: PR[]): Snapshot => ({
    ...{ agents: [], tasks: [], errors: {}, prs },
  });
  const look = (seen: Parameters<typeof compare>[0], prs: PR[], read = true) =>
    compare(seen, data(prs), async () => assert.fail("Nothing is asked"), [], {
      ...{ open: noNews(), merged: [] },
      reviewed: { added: new Set(prs.map((p) => p.url)), read },
    });
  const first = await look(undefined, []);
  const asked = await look(first.seen, [review]);
  assert.equal(asked.found.length, 1);
  // Before the first answer since the restart.
  const restarted = await look(asked.seen, [], false);
  assert.deepEqual((await look(restarted.seen, [review])).found, []);
  const gone = await look(restarted.seen, []);
  assert.deepEqual(gone.found, []);
});
