import "../testing/setup.ts";
import { type ProfileId } from "../shared/schema/profiles.ts";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import {
  chmodSync,
  existsSync,
  lutimesSync,
  mkdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { folder } from "../testing/folder.ts";
import { imageLimit, screenshotFolder } from "../shared/screenshots.ts";
import { ask, checkers, checking, keyOf, pushes } from "./final.fixture.ts";
import { jpeg, png } from "./images.fixture.ts";
import { memory } from "./repositories.fixture.ts";
import { byHand, world, type World } from "./workflows.fixture.ts";

const day = 24 * 60;

// A pull request, without a workflow.
async function open(t: TestContext) {
  const w = await world(t, { on: false });
  const request = { ...w.approved(), workflow: undefined };
  await w.launch(request);
  w.write(request);
  w.openPull(request);
  w.state.listed = true;
  return w;
}

// A link gets its time from the real clock, and a test has its own.
function link(target: string, path: string) {
  symlinkSync(target, path);
  lutimesSync(path, new Date(), new Date());
}

type Files = Record<string, Buffer | string>;

// The files that the agent of a test leaves in its worktree, at the time of the test.
function leave(worktree: string, files: Files) {
  const place = join(worktree, screenshotFolder);
  mkdirSync(place, { recursive: true });
  for (const [name, content] of Object.entries(files)) {
    writeFileSync(join(place, name), content);
    utimesSync(join(place, name), new Date(), new Date());
  }
  return place;
}

// Its agent works, and `finish` ends it.
async function testing(w: World, use: ProfileId = "tester") {
  const { requestId } = await byHand(w, use);
  const worktree = join(w.trees, requestId);
  return {
    requestId,
    worktree,
    leave: (files: Files) => leave(worktree, files),
    finish: () => w.end(w.agent(requestId)),
  };
}

async function tested(w: World, files: Files) {
  const agent = await testing(w);
  agent.leave(files);
  agent.finish();
  return agent;
}

const shown = async (w: World) => (await w.read()).screenshots ?? [];

const load = (w: World, src: string) => fetch(w.page().origin + src);

const storeOf = (w: World) =>
  w.services.dbPath!.replace(/\.sqlite$/, "-screenshots.sqlite");

// How many Ducky stores.
function images(w: World) {
  const db = new DatabaseSync(storeOf(w), { readOnly: true });
  try {
    return Number(db.prepare("SELECT count(*) AS n FROM images").get()!.n);
  } finally {
    db.close();
  }
}

// Ducky cleans in the background.
async function until(done: () => boolean | Promise<boolean>) {
  for (let i = 0; i < 100; i++) {
    if (await done()) return;
    await new Promise(setImmediate);
  }
  assert.fail("It did not happen.");
}

const pair = (n: number, name = "home", size = "wide") => ({
  [`${n}-${name}-${size}-before.png`]: png(n, 1),
  [`${n}-${name}-${size}-after.png`]: png(n, 2),
});

test("The images of a task stay those of its test, whatever a later review of the interface leaves", async (t) => {
  const w = await open(t);
  await tested(w, pair(1));
  const before = await shown(w);
  assert.equal(before.length, 1);
  w.pass(1);
  const looking = await testing(w, "interface-reviewer");
  looking.leave(pair(1, "other"));
  looking.finish();
  assert.deepEqual(await shown(w), before);
});

test("The images of a test are shown with their commit, and stay without the worktree", async (t) => {
  const w = await open(t);
  const agent = await testing(w);
  agent.leave({
    ...pair(2, "home", "phone"),
    "10-last_one-wide-after.jpg": jpeg(30, 20),
    ...pair(1, "recipe-list"),
  });
  assert.deepEqual(await shown(w), [], "its agent still works");
  agent.finish();
  const [group, ...others] = await shown(w);
  assert.deepEqual(others, []);
  assert.equal(group.url, w.state.pull!.url);
  assert.equal(group.commit, w.state.pull!.headRefOid);
  assert.equal(group.outdated, false);
  assert.deepEqual(
    group.pairs.map((p) => [p.title, p.size, p.before?.width, p.after?.height]),
    [
      ["Recipe list", "wide", 1, 2],
      ["Home", "phone", 2, 2],
      ["Last one", "wide", undefined, 20],
    ],
  );
  assert.match(group.pairs[2].missing!, /before the change was not taken/);
  assert.equal(group.note, undefined);
  rmSync(agent.worktree, { recursive: true });
  assert.deepEqual(await shown(w), [group]);
  await w.restart();
  assert.deepEqual(await shown(w), [group]);
  const image = await load(w, group.pairs[0].before!.src);
  assert.equal(image.status, 200);
  assert.equal(image.headers.get("content-type"), "image/png");
  assert.equal(image.headers.get("x-content-type-options"), "nosniff");
  assert.equal(image.headers.get("cache-control"), "no-store");
  assert.deepEqual(Buffer.from(await image.arrayBuffer()), png(1, 1));
  const photo = await load(w, group.pairs[2].after!.src);
  assert.equal(photo.headers.get("content-type"), "image/jpeg");
});

test("A change that nobody sees has no images", async (t) => {
  const w = await open(t);
  (await testing(w)).finish();
  assert.deepEqual(await shown(w), []);
});

test("Ducky copies only real images, and says what it left out", async (t) => {
  const w = await open(t);
  const secret = join(folder("secret"), "private.png");
  writeFileSync(secret, png());
  const agent = await testing(w);
  const place = agent.leave({
    ...pair(1),
    "1-home-wide-after.png": "<script>alert(1)</script>",
    ...pair(2),
    "2-home-wide-after.png": png(1, 1, imageLimit),
    ...pair(3),
    "page.html": "<p>Hello</p>",
    "4-home-wide-after.svg": "<svg/>",
  });
  rmSync(join(place, "3-home-wide-after.png"));
  link(secret, join(place, "3-home-wide-after.png"));
  agent.finish();
  const [{ note, pairs }] = await shown(w);
  assert.deepEqual(
    pairs.map((p) => [!!p.before, !!p.after]),
    [
      [true, false],
      [true, false],
      [true, false],
    ],
  );
  assert.match(
    pairs[0].missing!,
    /after the change is not a whole PNG or JPEG/,
  );
  assert.match(pairs[1].missing!, /is larger than 5 MB/);
  assert.match(pairs[2].missing!, /is a link/);
  assert.match(note!, /left out 2 files with another name or format/);
});

test("Ducky opens no folder that is a link", async (t) => {
  const w = await open(t);
  const other = folder("other");
  leave(other, pair(1));
  const agent = await testing(w);
  link(join(other, screenshotFolder), join(agent.worktree, screenshotFolder));
  agent.finish();
  const [{ note, pairs }] = await shown(w);
  assert.deepEqual(pairs, []);
  assert.match(note!, /is a link, and Ducky opens only a real one/);
});

test("The images of an earlier test in the same worktree are not those of the next one", async (t) => {
  const w = await open(t);
  const agent = await testing(w);
  agent.leave(pair(1));
  const old = new Date(Date.now() - 60_000);
  for (const name of Object.keys(pair(1)))
    utimesSync(join(agent.worktree, screenshotFolder, name), old, old);
  agent.finish();
  assert.deepEqual(await shown(w), []);
});

test("Both images of a pair are together, also when each has its own number", async (t) => {
  const w = await open(t);
  const files = ["home", "list", "new", "end", "plan", "last"].flatMap(
    (name, i) => [
      [`${2 * i + 1}-${name}-wide-before.png`, png(i + 1, 1)],
      [`${2 * i + 2}-${name}-wide-after.png`, png(i + 1, 2)],
    ],
  );
  // Two screens with the same name stay apart.
  await tested(w, {
    ...Object.fromEntries(files.slice(0, 8)),
    ...pair(20, "same"),
    ...pair(21, "same"),
  });
  const [{ note, pairs }] = await shown(w);
  assert.equal(note, undefined);
  assert.deepEqual(
    pairs.map((p) => [p.title, p.before?.width, p.after?.width, p.missing]),
    [
      ["Home", 1, 1, undefined],
      ["List", 2, 2, undefined],
      ["New", 3, 3, undefined],
      ["End", 4, 4, undefined],
      ["Same", 20, 20, undefined],
      ["Same", 21, 21, undefined],
    ],
  );
});

test("Only the first six pairs are kept", async (t) => {
  const w = await open(t);
  await tested(
    w,
    Object.assign({}, ...[8, 7, 6, 5, 4, 3, 2, 1].map((n) => pair(n))),
  );
  const [{ note, pairs }] = await shown(w);
  assert.deepEqual(
    pairs.map((p) => p.before?.width),
    [1, 2, 3, 4, 5, 6],
  );
  assert.match(note!, /8 pairs\. Ducky keeps the first 6/);
});

test("After a new commit, the images are from an earlier version until the next test", async (t) => {
  const w = await open(t);
  await tested(w, pair(1));
  const [first] = await shown(w);
  pushes(w);
  const [old] = await shown(w);
  assert.equal(old.outdated, true);
  assert.equal(old.commit, first.commit);
  // Ducky cannot ask any more, and the last answer stays.
  w.state.listed = false;
  assert.equal((await shown(w))[0].outdated, true);
  w.state.listed = true;
  // A test that finds nothing visible does not remove them.
  await tested(w, {});
  assert.equal((await shown(w))[0].commit, first.commit);
  await tested(w, pair(3));
  const [last, ...others] = await shown(w);
  assert.deepEqual(others, []);
  assert.equal(last.outdated, false);
  assert.equal(last.commit, w.state.pull!.headRefOid);
  assert.equal(last.pairs[0].before!.width, 3);
  // Only the latest ones are stored.
  assert.equal((await load(w, first.pairs[0].before!.src)).status, 404);
  assert.equal((await load(w, last.pairs[0].before!.src)).status, 200);
});

test("An earlier test never takes the place of the last images", async (t) => {
  const w = await open(t);
  await tested(w, pair(1, "older"));
  w.pass(10);
  pushes(w);
  const newer = await testing(w);
  newer.leave(pair(1, "newer"));
  newer.finish();
  const titles = async () =>
    (await shown(w)).map((g) => [g.pairs[0].title, g.outdated]);
  assert.deepEqual(await titles(), [["Newer", false]]);
  // The owner writes to that agent again.
  const agent = w.agent(newer.requestId);
  w.set(agent, { status: "running" });
  assert.deepEqual(await titles(), [["Newer", false]]);
  w.end(agent);
  rmSync(newer.worktree, { recursive: true });
  assert.deepEqual(await titles(), [["Newer", false]]);
});

test("A test that works in the worktree of an earlier one does not change its images", async (t) => {
  const w = await open(t);
  const worktree = w.state.workspaces.at(-1)!.path;
  const inside = () => byHand(w, "tester", w.tool, { worktreeId: worktree });
  const first = await inside();
  leave(worktree, { ...pair(1), ...pair(2) });
  w.end(w.agent(first.requestId));
  const [before] = await shown(w);
  assert.equal(before.pairs.length, 2);
  w.pass(10);
  const { requestId } = await inside();
  rmSync(join(worktree, screenshotFolder), { recursive: true });
  leave(worktree, { "1-home-wide-before.png": png(9, 9) });
  assert.deepEqual(await shown(w), [before]);
  leave(worktree, pair(1));
  w.end(w.agent(requestId));
  const [after] = await shown(w);
  assert.equal(after.pairs.length, 1);
  assert.ok(after.pairs[0].after);
});

test("A test without a real image keeps those of an earlier one, and says so", async (t) => {
  const w = await open(t);
  await tested(w, pair(1));
  const [before] = await shown(w);
  for (const files of [
    { "README.md": "Nothing to see." },
    { "1-home-wide-after.png": "no image" },
  ] as Files[]) {
    w.pass(10);
    await tested(w, files);
    const [{ note, ...group }] = await shown(w);
    assert.deepEqual(
      { ...group, note: undefined },
      { ...before, note: undefined },
    );
    assert.match(note!, /A later test left no image that Ducky can show/);
  }
  assert.equal((await load(w, before.pairs[0].before!.src)).status, 200);
});

test("A folder that cannot be read brings back no earlier test", async (t) => {
  const w = await open(t);
  await tested(w, pair(1, "older"));
  w.pass(10);
  const newer = await testing(w);
  const place = newer.leave(pair(1, "newer"));
  newer.finish();
  assert.equal((await shown(w))[0].pairs[0].title, "Newer");
  chmodSync(place, 0);
  t.after(() => chmodSync(place, 0o700));
  assert.equal((await shown(w))[0].pairs[0].title, "Newer");
});

test("The page works without the store of the images", async (t) => {
  const w = await open(t);
  await tested(w, pair(1));
  assert.equal((await shown(w)).length, 1);
  const db = new DatabaseSync(storeOf(w));
  t.after(() => db.close());
  // As another version of Ducky could write it.
  for (const record of ["{}", "no JSON"]) {
    db.prepare("UPDATE screenshots SET record=?").run(record);
    const { prs, screenshots } = await w.read();
    assert.equal(prs.length, 1);
    assert.equal(screenshots?.length, 1, "the images are read again");
  }
  assert.equal((await w.read()).errors.screenshots, undefined);
  db.exec("DROP TABLE screenshots");
  const { errors, prs, screenshots } = await w.read();
  assert.equal(prs.length, 1);
  assert.deepEqual(screenshots ?? [], []);
  // A failure does not look like a change that nobody sees.
  assert.match(errors.screenshots!, /could not read the images/);
});

test("Ducky starts with a damaged file of images, and says so", async (t) => {
  const w = await open(t);
  await tested(w, pair(1));
  assert.equal((await shown(w)).length, 1);
  await w.restart(() => {
    for (const end of ["-wal", "-shm", "-journal"])
      rmSync(storeOf(w) + end, { force: true });
    writeFileSync(storeOf(w), "This is no database.".repeat(500));
  });
  const { errors, prs, screenshots } = await w.read();
  assert.equal(prs.length, 1);
  assert.match(errors.screenshots!, /projects-screenshots|cannot open/);
  // Those of a worktree that is still there are read again.
  const { src } = screenshots![0].pairs[0].before!;
  assert.equal((await load(w, src)).status, 200);
  // Ducky leaves the file as it is.
  assert.match(readFileSync(storeOf(w), "utf8"), /^This is no database/);
});

test("The images of a repository that no project has go after 30 days", async (t) => {
  const w = await open(t);
  await tested(w, pair(1));
  const [{ pairs }] = await shown(w);
  const { sourceId } = w.project;
  await w.post("projects/remove", { sourceId });
  w.pass(29 * day);
  await w.observe();
  assert.equal(images(w), 2);
  w.pass(day + 61);
  await w.observe();
  await until(() => images(w) === 0);
  assert.equal((await load(w, pairs[0].before!.src)).status, 404);
});

test("The images go 30 days after the pull request is merged or closed", async (t) => {
  for (const end of ["MERGED", "CLOSED"] as const) {
    const w = await open(t);
    const agent = await tested(w, pair(1));
    const [{ pairs }] = await shown(w);
    const { src } = pairs[0].before!;
    // It stays open for long.
    w.pass(40 * day);
    await w.observe();
    assert.equal((await shown(w)).length, 1);
    w.state.pullState = end;
    w.state.closedAt = new Date().toISOString();
    w.pass(29 * day);
    await w.observe();
    assert.equal((await load(w, src)).status, 200, end);
    w.pass(day + 61);
    w.state.githubDown = true;
    await w.observe();
    assert.equal((await load(w, src)).status, 200, "GitHub did not answer");
    w.state.githubDown = false;
    w.pass(61);
    await w.observe();
    await until(async () => (await load(w, src)).status === 404);
    // The worktree still has them, and they do not come back.
    assert.ok(existsSync(join(agent.worktree, screenshotFolder)));
    assert.deepEqual(await shown(w), []);
    t.mock.timers.reset();
  }
});

test("Without its project in Ducky, an image is not there", async (t) => {
  const w = await open(t);
  await tested(w, pair(1));
  const [{ pairs }] = await shown(w);
  const { src } = pairs[0].before!;
  assert.equal((await load(w, src)).status, 200);
  assert.equal(
    (await w.post("projects/remove", { sourceId: w.project.sourceId })).status,
    200,
  );
  assert.equal((await load(w, src)).status, 404);
  assert.deepEqual(await shown(w), []);
});

test("Git ignores the images in every worktree of the project", async (t) => {
  const w = await open(t);
  const agent = await testing(w);
  const path = `${screenshotFolder}/1-home-wide-after.png`;
  assert.equal(await memory.git.isIgnored(agent.worktree, path), true);
});

test("A final check can see the images of its pull request, and no others", async (t) => {
  const w = await checking(t);
  w.state.listed = true;
  assert.equal((await ask(w)).body.screenshots, undefined);
  await tested(w, pair(1));
  const { body } = await ask(w);
  const { commit, ofThisCommit, pairs } = body.screenshots;
  assert.equal(commit, w.state.pull!.headRefOid);
  assert.equal(ofThisCommit, true);
  const { title, size, before, after } = pairs[0];
  assert.deepEqual([title, size], ["Home", "wide"]);
  const { origin } = w.page();
  assert.match(before, new RegExp(`^${origin}/api/check/screenshots/`));
  const key = keyOf(checkers(w).at(-1)!.prompt);
  const get = (address: string, given = key) =>
    fetch(address, { headers: { authorization: "Bearer " + given } });
  const image = await get(after);
  assert.equal(image.headers.get("content-type"), "image/png");
  assert.deepEqual(Buffer.from(await image.arrayBuffer()), png(1, 2));
  // Not at the address of the page, and not without the key.
  assert.equal((await get(after.replace("/check", ""))).status, 403);
  assert.equal((await get(after, "x".repeat(43))).status, 401);
  assert.equal((await fetch(after)).status, 401);
  const unknown = `${origin}/api/check/screenshots/${crypto.randomUUID()}`;
  assert.equal((await get(unknown)).status, 404);
  await w.post("workflows", { type: "stop", id: (await w.run()).id });
  assert.equal((await get(after)).status, 401);
});

test("A check with many images asks the agent tools once", async (t) => {
  const w = await checking(t);
  w.state.listed = true;
  await tested(w, { ...pair(1), ...pair(2) });
  await shown(w);
  const key = keyOf(checkers(w).at(-1)!.prompt);
  let asked = 0;
  for (const tool of w.services.orchestrators) {
    const { inventory } = tool;
    t.mock.method(tool, "inventory", (...given: []) => {
      asked++;
      return inventory.apply(tool, given);
    });
  }
  const { body } = await ask(w);
  const tools = w.services.orchestrators.length;
  assert.equal(asked, tools);
  const get = (address: string) =>
    fetch(address, { headers: { authorization: "Bearer " + key } });
  const all = body.screenshots.pairs.flatMap(
    (p: { before: string; after: string }) => [p.before, p.after],
  );
  for (const image of await Promise.all(all.map(get)))
    assert.equal(image.status, 200);
  assert.equal(asked, tools);
  // Its agent ends without an answer, so the key soon opens nothing.
  w.end(w.agent(checkers(w).at(-1)!.requestId));
  w.pass(2);
  assert.equal((await get(all[0])).status, 401);
  assert.equal(asked, 2 * tools);
});
