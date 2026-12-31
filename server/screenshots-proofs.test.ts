import "../testing/setup.ts";
import { diskHere } from "./computers/disk.ts";
import assert from "node:assert/strict";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test, type TestContext } from "node:test";
import { type Bot } from "../shared/schema/bots.ts";
import { type Screenshots } from "../shared/schema/screenshots.ts";
import { videoLimit } from "../shared/screenshots.ts";
import {
  answer,
  ask,
  checkers,
  mergeable,
  proof as asksProof,
} from "./final.fixture.ts";
import { leave, png, type Files } from "./images.fixture.ts";
import { inReview } from "./local.fixture.ts";
import { createScreenshots } from "./screenshots.ts";
import { mp4, webm } from "./videos.fixture.ts";
import {
  automatic,
  byHand,
  lead,
  uuid,
  world,
  type World,
} from "./workflows.fixture.ts";

const pair = (n: number, name = "home") => ({
  [`${n}-${name}-wide-before.png`]: png(n, 1),
  [`${n}-${name}-wide-after.png`]: png(n, 2),
});

const shown = async (w: Pick<World, "read">) =>
  (await w.read()).screenshots ?? [];

const titles = ({ pairs }: Screenshots) => pairs.map((p) => p.title);

const withTester = async (w: World) => {
  const tester: Bot = { ...w.bots[1], kind: "tester" };
  await w.post("bots", { type: "save", bots: [tester] });
  w.bots[1] = tester;
};

const load = (w: Pick<World, "page">, src: string, range?: string) =>
  fetch(w.page().origin + src, { headers: range ? { range } : {} });

const videosIn = (w: World) => {
  const db = new DatabaseSync(
    w.services.dbPath!.replace(/\.sqlite$/, "-screenshots.sqlite"),
    { readOnly: true },
  );
  const { n } = db
    .prepare("SELECT count(*) AS n FROM images WHERE type LIKE 'video/%'")
    .get()!;
  db.close();
  return n;
};

// The agent of a launch leaves these files, and ends.
function leaves(w: World, requestId: string, files: Files) {
  leave(join(w.trees, requestId), files);
  w.end(w.agent(requestId));
}

// A pull request without a workflow. Each test is a click of the owner.
async function open(t: TestContext) {
  const w = await world(t, { on: false });
  const request = { ...w.approved(), workflow: undefined };
  await w.launch(request);
  w.write(request);
  w.openPull(request);
  w.state.listed = true;
  return Object.assign(w, {
    async tested(files: Files) {
      w.pass(1);
      const { requestId } = await byHand(w, "tester");
      leaves(w, requestId, files);
      return (await shown(w))[0];
    },
  });
}

test("The images of a review in Ducky are there before its pull request, and go with it", async (t) => {
  const l = await inReview(t, { prepare: withTester });
  const [{ requestId }] = l.reviewers;
  const films = { ...pair(1), "2-way.webm": webm() };
  leave(join(l.trees, requestId), films);
  await l.reviews();
  const [group] = await shown(l);
  const { id } = await l.task();
  const { commit } = (await l.task()).local!;
  assert.equal(group.url, "run:" + id);
  assert.deepEqual(titles(group), ["Home"]);
  assert.deepEqual([group.outdated, group.commit], [false, commit]);
  assert.equal((await load(l, group.pairs[0].after!.src)).status, 200);
  await l.observe();
  await l.opens();
  const [moved, ...others] = await shown(l);
  assert.deepEqual(others, []);
  assert.equal(moved.url, l.state.pull!.url);
  assert.deepEqual(moved.pairs, group.pairs);
  assert.equal((await load(l, moved.video!.src)).status, 200);
});

test("The images of work that ended without a pull request go after 30 days", async (t) => {
  const l = await inReview(t, { prepare: withTester });
  leaves(l, l.reviewers[0].requestId, pair(1));
  assert.equal((await shown(l)).length, 1);
  const { id } = await l.task();
  const day = 24 * 60;
  l.pass(31 * day);
  const gone = async () => {
    for (let i = 0; i < 100; i++) {
      if (!(await shown(l)).length) return true;
      await new Promise(setImmediate);
    }
    return false;
  };
  await l.observe();
  assert.equal(await gone(), false, "its workflow still waits");
  const { status } = await l.post("workflows", { type: "dismiss", id });
  assert.equal(status, 200);
  l.pass(2 * 60);
  await l.observe();
  assert.equal(await gone(), true);
});

test("A proof that a final check asked for adds its images, and another test replaces them", async (t) => {
  const review = [uuid(2)];
  const w = await world(t, { ...automatic, review, final: lead });
  await withTester(w);
  const request = await w.reviewing(mergeable);
  w.state.listed = true;
  const [{ requestId: tester }] = request.workflow!.review!;
  const checks = async () => {
    w.pass(3);
    await w.observe();
    await w.observe();
  };
  leaves(w, tester, { ...pair(1), ...pair(2, "list") });
  await checks();
  assert.equal(checkers(w).length, 1, JSON.stringify((await w.run()).state));
  const { body } = await ask(w);
  assert.equal(body.screenshots.pairs[0].from, tester);
  await answer(w, { ...asksProof, reviewer: tester });
  await w.observe();
  const asked = w.state.started.at(-1)!.requestId;
  leaves(w, asked, { ...pair(3, "menu"), ...pair(4, "list") });
  await checks();
  const [group] = await shown(w);
  assert.deepEqual(
    group.pairs.map((p) => [p.title, p.from, p.before?.width]),
    [
      ["Menu", asked, 3],
      ["List", asked, 4],
      ["Home", tester, 1],
    ],
  );
  for (const { after } of group.pairs)
    assert.equal((await load(w, after!.src)).status, 200);
  w.pass(1);
  const { requestId } = await byHand(w, "tester");
  leaves(w, requestId, pair(1, "other"));
  assert.deepEqual(titles((await shown(w))[0]), ["Other"]);
});

test("A video is copied, given in parts, and goes with the images", async (t) => {
  const w = await open(t);
  const film = mp4(2.5, { pixels: 500 });
  const { note, pairs, video } = await w.tested({
    ...{ ...pair(1), "2-open-the-list.mp4": film },
  });
  assert.equal(note, undefined);
  assert.equal(pairs.length, 1);
  assert.deepEqual(
    [video!.title, video!.seconds, video!.type, video!.commit],
    ["Open the list", 2.5, "video/mp4", w.state.pull!.headRefOid],
  );
  const whole = await load(w, video!.src);
  assert.equal(whole.status, 200);
  assert.equal(whole.headers.get("accept-ranges"), "bytes");
  assert.equal(whole.headers.get("content-type"), "video/mp4");
  assert.deepEqual(Buffer.from(await whole.arrayBuffer()), film);
  const part = await load(w, video!.src, "bytes=4-7");
  assert.equal(part.status, 206);
  assert.equal(part.headers.get("content-range"), `bytes 4-7/${film.length}`);
  assert.equal(await part.text(), "ftyp");
  const wrong = await load(w, video!.src, "bytes=9999-");
  assert.equal(wrong.status, 416);
  assert.equal(wrong.headers.get("content-range"), `bytes */${film.length}`);
  // An image has no parts.
  const image = await load(w, pairs[0].after!.src, "bytes=0-1");
  assert.equal(image.status, 200);
  assert.equal(image.headers.get("accept-ranges"), null);
});

test("A video that Ducky cannot take stops nothing, and the note says why", async (t) => {
  const w = await open(t);
  const large = Buffer.alloc(videoLimit + 1);
  const cases: [Buffer | string, RegExp][] = [
    [large, /^The video is larger than 20 MB\.$/],
    [mp4(40), /^The video is longer than 30 seconds\.$/],
    [mp4(0), /^The video does not say its length\.$/],
    ["no video", /^The video is not a whole MP4 or WebM video\.$/],
  ];
  for (const [film, why] of cases) {
    const group = await w.tested({ ...pair(1), "2-list.mp4": film });
    assert.match(group.note!, why);
    assert.equal(group.video, undefined);
    assert.match(group.noVideo!.why, why);
    assert.equal(group.noVideo!.from, group.pairs[0].from);
    assert.deepEqual(titles(group), ["Home"]);
  }
  // One that Ducky takes ends that.
  const { noVideo, video } = await w.tested({ "1-list.mp4": mp4() });
  assert.ok(video);
  assert.equal(noVideo, undefined);
});

test("New images keep the video, and a new video keeps the images", async (t) => {
  const w = await open(t);
  // Without images of before.
  const first = await w.tested({ "1-list.webm": webm() });
  assert.deepEqual([first.pairs, first.note], [[], undefined]);
  assert.equal(first.video!.title, "List");
  const second = await w.tested(pair(1));
  assert.deepEqual(second.video, first.video);
  assert.deepEqual(titles(second), ["Home"]);
  const third = await w.tested({
    ...{ "1-menu.mp4": mp4(), "2-other.mp4": mp4() },
  });
  assert.equal(third.note, "The test has 2 videos. Ducky keeps the first one.");
  assert.equal(third.video!.title, "Menu");
  assert.deepEqual(third.pairs, second.pairs);
  assert.equal(third.commit, second.commit);
  assert.equal(videosIn(w), 1);
  assert.equal((await load(w, first.video!.src)).status, 404);
  assert.equal((await load(w, third.pairs[0].after!.src)).status, 200);
  // A test without anything changes only the note.
  const last = await w.tested({ "1-menu.mp4": "no video" });
  assert.deepEqual([last.video, last.pairs], [third.video, third.pairs]);
  assert.match(last.note!, /^A later test left no image .* The video is not/);
  assert.notEqual(last.noVideo!.from, last.video!.from);
});

test("A final check knows that there is a video, and cannot open it", async (t) => {
  const review = [uuid(2)];
  const w = await world(t, { ...automatic, review, final: lead });
  await withTester(w);
  const request = await w.reviewing(mergeable);
  leaves(w, request.workflow!.review![0].requestId, { "1-list.mp4": mp4() });
  w.pass(3);
  await w.observe();
  await w.observe();
  const { video } = (await ask(w)).body.screenshots;
  assert.deepEqual(video, {
    ...{ title: "List", seconds: 2, note: "You cannot see it." },
    commit: w.state.pull!.headRefOid,
  });
  w.state.listed = true;
  const [group] = await shown(w);
  const id = group.video!.src.split("/").at(-1);
  const path = "/api/check/screenshots/" + id;
  const opened = await ask(w, undefined, undefined, path);
  assert.equal(opened.status, 404);
});

test("A final check knows why the only video of a test is missing", async (t) => {
  const review = [uuid(2)];
  const w = await world(t, { ...automatic, review, final: lead });
  await withTester(w);
  const request = await w.reviewing(mergeable);
  leaves(w, request.workflow!.review![0].requestId, { "1-list.mp4": mp4(45) });
  w.pass(3);
  await w.observe();
  await w.observe();
  const { body } = await ask(w);
  assert.equal(
    body.screenshots.noVideo,
    "The video is longer than 30 seconds.",
  );
  assert.equal(body.screenshots.video, undefined);
});

test("Many tests need one read of the projects and of the workflows", async () => {
  const reads = { projects: 0, runs: 0, run: 0 };
  const launches = Array.from({ length: 50 }, (_, i) => ({
    ...{ requestId: uuid(100 + i), workflow: uuid(200 + i), projectId: "p" },
    ...{ profile: "tester", status: "started", workspaceId: "/none/" + i },
    ...{ revision: "a".repeat(40), createdAt: new Date().toISOString() },
  }));
  const runs = launches.map(({ workflow }) => ({
    ...{ id: workflow, next: { local: {} } },
  }));
  const asked: string[] = [];
  const stores = {
    projects: {
      allAssignments: () => launches,
      list: () => (reads.projects++, []),
    },
    workflows: { runs: () => (reads.runs++, runs), run: () => reads.run++ },
    screenshots: { all: () => [], of: (key: string) => void asked.push(key) },
  };
  const images = createScreenshots(
    { disk: diskHere } as Parameters<typeof createScreenshots>[0],
    stores as unknown as Parameters<typeof createScreenshots>[1],
  );
  const catalog = { agents: [], errors: [], older: [], unsure: [] };
  await images.collect(
    catalog as unknown as Parameters<typeof images.collect>[0],
  );
  assert.equal(asked.length, 50);
  assert.deepEqual(reads, { projects: 1, runs: 1, run: 0 });
});
