import "../testing/setup.ts";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { setImmediate } from "node:timers/promises";
import { createChanges, share, type Saved } from "./refresh.ts";
import { touching, type Touch } from "./touched.ts";

const of = (...ids: string[]): Touch => ({ kind: "projects", ids });

// Builds that end when the test says so, and what each one was asked to read again.
function world(
  t: TestContext,
  options: {
    concerns?: (touch: Touch) => Touch | undefined;
    saved?: () => Saved<string> | undefined;
  } = {},
) {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 1_000_000 });
  const asked: (Touch | undefined)[] = [];
  const ends: ((value: string) => void)[] = [];
  const changes = createChanges();
  const shared = share(
    (touch) =>
      new Promise<string>((resolve) => {
        asked.push(touch);
        ends.push(resolve);
      }),
    changes,
    { kept: true, ...options },
  );
  t.after(() => shared.close());
  async function end(value: string, i = ends.length - 1) {
    ends[i](value);
    await setImmediate();
  }
  // A page that has a full refresh.
  async function opened() {
    const first = shared.show();
    await end("first");
    await first;
  }
  return { asked, changes, shared, end, opened };
}

test("An action reads only the touched project again, then everything", async (t) => {
  const w = world(t);
  await w.opened();
  w.changes.add(of("a"));
  // Before any page asks, because one is open.
  assert.deepEqual(w.asked, [undefined, of("a")]);
  const page = w.shared.show();
  await w.end("after");
  const { value, running } = await page;
  assert.deepEqual([value, running], ["after", true]);
  assert.deepEqual(w.asked, [undefined, of("a"), undefined]);
});

test("A refresh from before an action is not shown, and nobody waits for it", async (t) => {
  const w = world(t);
  await w.opened();
  t.mock.timers.tick(14_000);
  assert.equal(w.asked.length, 2);
  w.changes.add(of("a"));
  const page = w.shared.show();
  await w.end("after");
  assert.equal((await page).value, "after");
  // The old one ends last.
  await w.end("before", 1);
  assert.equal((await w.shared.show()).value, "after");
});

test("Two actions at once are both in one answer", async (t) => {
  const w = world(t);
  await w.opened();
  w.changes.add(of("a"));
  w.changes.add(of("b"));
  const page = w.shared.show();
  await w.end("both");
  assert.equal((await page).value, "both");
  assert.deepEqual(w.asked[2], of("a", "b"));
});

test("The page of another project is answered at once", async (t) => {
  const w = world(t, { concerns: touching("b") });
  await w.opened();
  w.changes.add(of("a"));
  assert.equal((await w.shared.show()).value, "first");
  assert.deepEqual(w.asked, [undefined]);
});

test("A decision waits for a full refresh that started after the change", async (t) => {
  const w = world(t);
  await w.opened();
  t.mock.timers.tick(13_000);
  assert.equal(await w.shared.recent(), "first");
  w.changes.add(of("a"));
  await w.end("touched");
  let decided: string | undefined;
  void w.shared.recent().then((value) => (decided = value));
  await setImmediate();
  assert.equal(decided, undefined);
  await w.end("full");
  assert.equal(decided, "full");
  t.mock.timers.tick(14_000);
  const older = w.shared.recentShown();
  await w.end("newer");
  assert.equal((await older).value, "newer");
});

test("A decision never gets the page from before the restart", async (t) => {
  const saved = { value: "saved", text: '"saved"', at: 999_000 };
  const w = world(t, { saved: () => saved });
  const page = await w.shared.show();
  assert.deepEqual([page.value, page.checking], ["saved", true]);
  const decision = w.shared.recentShown();
  await w.end("read");
  assert.equal((await decision).value, "read");
});

test("Asking for what is there starts nothing", async (t) => {
  const w = world(t);
  assert.equal(w.shared.last(), undefined);
  assert.equal(w.asked.length, 0);
  await w.opened();
  // The page went away, and its last timer with it.
  t.mock.timers.tick(14_000);
  await w.end("second");
  t.mock.timers.tick(60_000);
  await setImmediate();
  const builds = w.asked.length;
  w.changes.add(of("app"));
  for (let i = 0; i < 100; i++) w.shared.last();
  t.mock.timers.tick(600_000);
  await setImmediate();
  assert.equal(w.asked.length, builds);
  assert.equal(w.shared.last()!.behind, true);
});

test("What is there is the newest result, also one that no page is shown", async (t) => {
  const w = world(t);
  await w.opened();
  const first = w.shared.last()!;
  assert.deepEqual(first, {
    ...{ text: '"first"', at: 1_000_000 },
    ...{ behind: false, failing: false },
  });
  t.mock.timers.tick(14_000);
  assert.equal(w.asked.length, 2);
  // The page is closed, so nothing is read again on top of the second one.
  t.mock.timers.tick(41_000);
  w.changes.add(of("app"));
  await w.end("full");
  assert.deepEqual(w.shared.last(), {
    ...{ text: '"full"', at: 1_055_000 },
    ...{ behind: true, failing: false },
  });
});

test("The age of a touched result is that of the full refresh before it", async (t) => {
  const w = world(t);
  await w.opened();
  t.mock.timers.tick(5_000);
  w.changes.add(of("app"));
  await w.end("touched");
  assert.deepEqual(w.shared.last(), {
    ...{ text: '"touched"', at: 1_000_000 },
    ...{ behind: false, failing: false },
  });
  // The full refresh that follows ends while another touched one runs.
  t.mock.timers.tick(1_000);
  w.changes.add(of("app"));
  const [full, touched] = [w.asked.length - 2, w.asked.length - 1];
  assert.deepEqual([w.asked[full], w.asked[touched]], [undefined, of("app")]);
  await w.end("full", full);
  await w.end("newest", touched);
  const { at, text } = w.shared.last()!;
  assert.deepEqual([text, at], ['"newest"', 1_000_000]);
});

test("What is there says that it is from before the restart", async (t) => {
  let reads = 0;
  const saved = { value: "saved", text: '"saved"', at: 999_000 };
  const w = world(t, { saved: () => (reads++, saved) });
  const last = { text: '"saved"', at: 999_000, failing: false };
  assert.deepEqual(w.shared.last(), {
    ...{ ...last, behind: false, restarted: true },
  });
  w.changes.add();
  assert.deepEqual(w.shared.last(), {
    ...{ ...last, behind: true, restarted: true },
  });
  assert.deepEqual([reads, w.asked.length], [1, 0]);
  // A page never gets it after a change.
  const page = w.shared.show();
  await w.end("read");
  assert.equal((await page).value, "read");
  assert.equal(w.shared.last()!.restarted, undefined);
});

test("What is there says that the last refresh failed", async (t) => {
  t.mock.method(process.stderr, "write", () => true);
  let fail = false;
  const shared = share(
    async () => {
      if (fail) throw Error("Away");
      return "first";
    },
    createChanges(),
    { kept: true },
  );
  t.after(() => shared.close());
  await shared.show();
  fail = true;
  await shared.show(true).catch(() => {});
  assert.deepEqual(
    [shared.last()!.text, shared.last()!.failing],
    ['"first"', true],
  );
});
