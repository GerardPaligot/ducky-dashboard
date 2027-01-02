import "../../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { setImmediate } from "node:timers/promises";
import { type AccountRef } from "../../shared/schema/quotas.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { type ClickKind, type Kind } from "./click-kinds.ts";
import { createClicks, type Act, type Message } from "./clicks.ts";
import { clickOn } from "../../shared/state/clicked.ts";

const uuid = (n: number) =>
  "00000000-0000-4000-8000-" + String(n).padStart(12, "0");

class Answer extends Error {
  status: number;
  changed?: { run: string; at: number };
  confirm?: string;
  account?: AccountRef;
  constructor(
    status: number,
    message = "",
    changed?: Answer["changed"],
    confirm?: string,
  ) {
    super(message);
    Object.assign(this, { status, changed, confirm });
    this.status = status;
  }
}

const failureOf = (error: unknown) =>
  error instanceof Answer && error.status !== 503
    ? {
        refused: error.status < 500,
        reason: error.message || undefined,
        changed: error.changed,
        confirm: error.confirm,
        account: error.account,
      }
    : { refused: false };

const kinds: Partial<Record<ClickKind, Kind<any>>> = {
  merge: { call: "merge" },
  written: { call: "end-task" },
  star: {
    call: "star",
    isChoice: () => true,
    apply: (data, { projectId }) => ({ ...data, starred: [projectId] }),
  },
  launch: {
    call: "launch",
    doubt: (body) =>
      (body as { status: string }).status === "started"
        ? undefined
        : "Launch uncertain. Check Paseo.",
    happened: (data, { requestId }) =>
      !!data.assignments?.some(
        (a) => a.requestId === requestId && a.status === "started",
      ),
  },
};

// The locks and the channel of one browser.
function browser() {
  const held = new Map<string, Promise<void>>();
  const tabs = new Set<(message: Message) => void>();
  return {
    lock: {
      async take(name: string, run: (free: boolean) => Promise<void>) {
        if (held.has(name)) return run(false);
        const over = run(true).finally(() => held.delete(name));
        held.set(name, over);
        return over;
      },
      free: async (name: string) => held.get(name),
    },
    held,
    join(hear: (message: Message) => void) {
      tabs.add(hear);
      return {
        post: (message: Message) =>
          tabs.forEach((tab) => {
            // As a real channel, which copies what it sends.
            if (tab !== hear) tab(structuredClone(message));
          }),
        close: () => void tabs.delete(hear),
      };
    },
  };
}

type Request = {
  call: string;
  value: any;
  answer: (body?: unknown, changed?: { run: string; at: number }) => void;
  refuse: (error: Error) => void;
};

function page(own = kinds, at = browser()) {
  const requests: Request[] = [];
  const timers = new Map<object, { run: () => void; ms: number }>();
  let rereads = 0;
  let clicks!: ReturnType<typeof createClicks>;
  const line = at.join((message) => clicks.heard(message));
  clicks = createClicks({
    kindOf: (name) => own[name],
    send: (call, value) =>
      new Promise((resolve, refuse) =>
        requests.push({
          ...{ call, value, refuse },
          answer: (body, changed) => resolve({ body, changed }),
        }),
      ),
    ...{ failureOf, lock: at.lock, channel: line, limit: 120_000 },
    readAgain: () => void rereads++,
    later(run, ms) {
      const timer = {};
      timers.set(timer, { run, ms });
      return timer;
    },
    cancel: (timer) => void timers.delete(timer as object),
  });
  return {
    ...{ clicks, requests, line },
    rereads: () => rereads,
    // Ends the timers of this length.
    async pass(ms: number) {
      for (const [key, timer] of [...timers])
        if (timer.ms === ms) {
          timers.delete(key);
          timer.run();
        }
      await setImmediate();
    },
    phases: () => clicks.list().map((c) => c.phase),
    async merge(more: Partial<Extract<Act, { kind: "merge" }>> = {}) {
      const done = clicks.act({
        ...{ kind: "merge", request: { url: "a" } as any },
        ...{ on: ["a#1", "Task:1"], title: "#1", ...more },
      });
      await setImmediate();
      return done;
    },
  };
}

let reads = 0;

const data = (
  startedAt?: number,
  more: Partial<Snapshot> = {},
  run = "one",
): Snapshot => ({
  ...{ agents: [], prs: [], tasks: [], errors: {}, asked: ++reads },
  ...(startedAt !== undefined && {
    refresh: { age: 0, running: false, run, startedAt },
  }),
  ...more,
});

const label = (p: ReturnType<typeof page>, view: Snapshot, key = "a#1") =>
  clickOn([key], p.clicks.lay(view))?.label;

test("A click is there before its request, and stays during a slow answer", async () => {
  const p = page();
  const sent: number[] = [];
  p.clicks.subscribe(() => sent.push(p.requests.length));
  p.clicks.act({
    ...{ kind: "merge", request: {} as any, on: ["a#1"], title: "#1" },
  });
  assert.equal(label(p, data(1)), "Merging…");
  // Nothing was sent when the page heard of it.
  assert.deepEqual(sent, [0]);
  await setImmediate();
  assert.equal(p.requests.length, 1);
  for (const startedAt of [2, 3, 4000]) {
    p.clicks.arrived(data(startedAt));
    p.clicks.cover([data(startedAt)]);
    assert.equal(label(p, data(startedAt)), "Merging…");
  }
});

test("The old state never shows, whatever the order of the answers", async () => {
  const p = page();
  await p.merge();
  p.requests[0].answer({}, { run: "one", at: 1000 });
  await setImmediate();
  assert.equal(p.rereads(), 1);
  // Built before the merge, and it arrives after its confirmation.
  const old = data(999);
  p.clicks.arrived(old);
  p.clicks.cover([old]);
  assert.equal(label(p, old), "Merged");
  assert.ok(p.clicks.busyOn(["Task:1"]));
  // The same moment counts as newer.
  const next = data(1000);
  p.clicks.arrived(next);
  assert.equal(label(p, next), undefined);
  p.clicks.cover([next]);
  assert.deepEqual(p.phases(), []);
});

test("An answer that comes after a newer refresh is over at once", async () => {
  const p = page();
  await p.merge();
  const newer = data(2000);
  p.clicks.arrived(newer);
  p.requests[0].answer({}, { run: "one", at: 1000 });
  await setImmediate();
  assert.equal(label(p, newer), undefined);
  assert.equal(p.clicks.busyOn(["a#1"]), undefined);
});

test("After a restart, only the checked answer ends it", async () => {
  const p = page();
  await p.merge();
  p.requests[0].answer({}, { run: "one", at: 1000 });
  await setImmediate();
  const unchecked = data(5, {}, "two");
  unchecked.refresh!.checking = true;
  assert.equal(label(p, unchecked), "Merged");
  assert.equal(label(p, data(5, {}, "two")), undefined);
});

test("Without a header, the next answer that was asked for after the end counts", async () => {
  const p = page();
  const before = data(undefined, { asked: p.clicks.asked() });
  await p.merge();
  const during = data(undefined, { asked: p.clicks.asked() });
  p.requests[0].answer({});
  await setImmediate();
  assert.equal(label(p, before), "Merged");
  assert.equal(label(p, during), "Merged");
  const after = data(undefined, { asked: p.clicks.asked() });
  assert.equal(label(p, after), undefined);
});

test("The overview can be newer than the page of a project", async () => {
  const p = page();
  await p.merge();
  p.requests[0].answer({}, { run: "one", at: 1000 });
  await setImmediate();
  const [overview, project] = [data(1001), data(999)];
  p.clicks.arrived(overview);
  p.clicks.cover([overview, project]);
  assert.equal(label(p, overview), undefined);
  assert.equal(label(p, project), "Merged");
  // The old page of a project does not keep the buttons off.
  assert.equal(p.clicks.busyOn(["a#1"]), undefined);
  p.clicks.cover([overview, data(1002)]);
  assert.deepEqual(p.phases(), []);
});

for (const status of [400, 409, 499])
  test(`A refusal with ${status} gives the real state and the reason`, async () => {
    const p = page();
    await p.merge();
    p.requests[0].refuse(new Answer(status, "It changed."));
    await setImmediate();
    assert.equal(label(p, data(1)), undefined);
    assert.equal(p.clicks.busyOn(["a#1"]), undefined);
    const [click] = p.clicks.list();
    assert.deepEqual([click.phase, click.reason], ["failed", "It changed."]);
    // The next try takes its place, and Close forgets it.
    assert.equal(await p.merge(), true);
    assert.deepEqual(p.phases(), ["doing"]);
  });

for (const [status, reason] of [
  [500, "Look again."],
  [502, "GitHub did not confirm it."],
  [503, undefined],
] as const)
  test(`An error ${status} is not a failure`, async () => {
    const p = page();
    await p.merge();
    p.requests[0].refuse(
      new Answer(status, reason, reason && { run: "one", at: 1000 }),
    );
    await setImmediate();
    assert.equal(label(p, data(1)), "Checking…");
    if (reason) {
      // Built before the error.
      p.clicks.arrived(data(999, { asked: p.clicks.asked() }));
      assert.deepEqual(p.phases(), ["checking"]);
    }
    p.clicks.arrived(data(1000, { asked: p.clicks.asked() }));
    const [click] = p.clicks.list();
    assert.deepEqual([click.phase, click.reason], ["unsure", reason]);
    assert.equal(p.requests.length, 1);
  });

test("Without an answer, it checks until Ducky answers, and sends nothing again", async () => {
  const p = page();
  await p.merge();
  await p.pass(120_000);
  assert.deepEqual(p.phases(), ["checking"]);
  assert.ok(p.clicks.busyOn(["a#1"]));
  // A refresh that fails brings no answer. One that was asked before says nothing.
  p.clicks.arrived(data(undefined, { asked: 0 }));
  assert.deepEqual(p.phases(), ["checking"]);
  p.clicks.arrived(data(5, { asked: p.clicks.asked() }));
  assert.deepEqual(p.phases(), ["unsure"]);
  // Too late to count.
  p.requests[0].answer({}, { run: "one", at: 1 });
  await setImmediate();
  assert.deepEqual(p.phases(), ["unsure"]);
  assert.equal(p.requests.length, 1);
  p.clicks.close(p.clicks.list()[0].id);
  assert.deepEqual(p.phases(), []);
});

function start(p: ReturnType<typeof page>, said: Act["said"]) {
  p.clicks.act({
    ...{ kind: "launch", request: { requestId: uuid(1) } as any },
    ...{ on: ["Task:1"], title: "Task", said },
  });
  return setImmediate();
}

test("A start that Ducky has after an error is a success", async () => {
  const p = page();
  const told: unknown[] = [];
  await start(p, (body) => void told.push(body));
  p.requests[0].refuse(new Answer(502, "Look."));
  await setImmediate();
  const launched = { requestId: uuid(1), status: "started" } as any;
  p.clicks.arrived(
    data(5, { asked: p.clicks.asked(), assignments: [launched] }),
  );
  assert.deepEqual(p.phases(), []);
  assert.deepEqual(told, [undefined]);
});

test("A start that its tool did not confirm is never a success", async () => {
  const p = page();
  let told = false;
  await start(p, () => void (told = true));
  p.requests[0].answer({ status: "uncertain" }, { run: "one", at: 10 });
  await setImmediate();
  p.clicks.arrived(data(11));
  const [click] = p.clicks.list();
  assert.equal(click.phase, "unsure");
  assert.equal(click.reason, "Launch uncertain. Check Paseo.");
  assert.equal(told, false);
});

const star = (p: ReturnType<typeof page>, projectId: string) =>
  p.clicks.act({
    ...{ kind: "star", request: { projectId, starred: true } },
    ...{ scope: "star", title: projectId },
  });

const starred = (p: ReturnType<typeof page>, view = data(1)) =>
  p.clicks.lay(view).starred;

test("A small choice shows its value until the read after an error", async () => {
  const p = page();
  star(p, "a");
  assert.deepEqual(starred(p), ["a"]);
  // It has no words.
  assert.equal(p.clicks.lay(data(1)).clicks, undefined);
  await setImmediate();
  p.requests[0].refuse(new Answer(502, "Look."));
  await setImmediate();
  assert.deepEqual(starred(p), ["a"]);
  const real = data(5, { asked: p.clicks.asked(), starred: ["b"] });
  p.clicks.arrived(real);
  assert.deepEqual(starred(p, real), ["b"]);
  assert.deepEqual(p.phases(), ["unsure"]);
});

test("Quick small choices go in order, and the last one that worked counts", async () => {
  const p = page();
  for (const id of ["a", "b", "c"]) assert.equal(star(p, id), true);
  assert.deepEqual(starred(p), ["c"]);
  await setImmediate();
  const sent = () => p.requests.map((r) => r.value.projectId);
  assert.deepEqual(sent(), ["a"]);
  p.requests[0].answer({}, { run: "one", at: 10 });
  await setImmediate();
  assert.deepEqual(sent(), ["a", "b"]);
  p.requests[1].refuse(new Answer(409, "No."));
  await setImmediate();
  assert.deepEqual(sent(), ["a", "b", "c"]);
  assert.deepEqual(starred(p), ["c"]);
  p.requests[2].answer({}, { run: "one", at: 20 });
  await setImmediate();
  assert.deepEqual(starred(p, data(15, { starred: ["a"] })), ["c"]);
  assert.deepEqual(p.phases(), ["done", "failed", "done"]);
});

test("Data of its own is read until it can, and the request is sent once", async () => {
  let fails = true;
  const bodies: unknown[] = [];
  const p = page({
    account: {
      call: "choose-account",
      isChoice: () => true,
      async own(_, body) {
        bodies.push(body);
        if (fails) throw new Error("offline");
      },
    },
  });
  p.clicks.act({
    ...{ kind: "account", request: {} as any, scope: "account", title: "Me" },
  });
  await setImmediate();
  p.requests[0].answer("saved");
  await setImmediate();
  assert.deepEqual(p.phases(), ["done"]);
  // The snapshot says nothing about it.
  p.clicks.arrived(data(undefined, { asked: p.clicks.asked() }));
  p.clicks.cover([data(undefined, { asked: p.clicks.asked() })]);
  assert.deepEqual(p.phases(), ["done"]);
  fails = false;
  await p.pass(5000);
  assert.deepEqual(p.phases(), []);
  assert.deepEqual(bodies, ["saved", undefined]);
  assert.equal(p.requests.length, 1);
});

test("A read of its own decides what an error left open", async () => {
  for (const proof of [true, undefined] as const) {
    const p = page({
      removal: { call: "remove-project", own: async () => proof },
    });
    p.clicks.act({
      ...{ kind: "removal", request: {} as any, on: ["Worktrees"], title: "1" },
    });
    await setImmediate();
    p.requests[0].refuse(new Answer(502));
    await setImmediate();
    assert.deepEqual(p.phases(), proof ? [] : ["unsure"]);
  }
});

test("A later choice also ends the earlier one whose read it replaced", async () => {
  const ends: (() => void)[] = [];
  const own = () => new Promise<void>((resolve) => ends.push(resolve));
  const p = page({
    account: { call: "choose-account", isChoice: () => true, own },
  });
  for (const title of ["a", "b"])
    p.clicks.act({
      ...{ kind: "account", request: {} as any, scope: "account", title },
    });
  await setImmediate();
  p.requests[0].answer();
  await setImmediate();
  p.requests[1].answer();
  await setImmediate();
  ends[1]();
  await setImmediate();
  assert.deepEqual(p.phases(), []);
});

test("The same work sends one request, and another work goes on", async () => {
  const p = page();
  assert.equal(await p.merge(), true);
  assert.equal(await p.merge(), false);
  const elsewhere = { kind: "written", request: { id: "1" } } as const;
  assert.equal(
    p.clicks.act({ ...elsewhere, on: ["Task:1"], title: "Task" }),
    false,
  );
  assert.equal(
    p.clicks.act({ ...elsewhere, on: ["Task:2"], title: "Other" }),
    true,
  );
  await setImmediate();
  assert.equal(p.requests.length, 2);
  p.requests[0].refuse(new Answer(409, "No."));
  await setImmediate();
  assert.deepEqual(p.phases(), ["failed", "doing"]);
  assert.equal(label(p, data(1), "Task:2"), "Finishing…");
});

test("The next one of a stack is off, without the words", async () => {
  const p = page();
  await p.merge({ off: ["a#2"] });
  assert.equal(await p.merge({ on: ["a#2"] }), false);
  assert.ok(p.clicks.busyOn(["a#2"]));
  assert.equal(label(p, data(1), "a#2"), undefined);
});

test("What had to come first can fail, and then nothing is sent", async () => {
  const p = page();
  await p.merge({ first: () => Promise.reject(new Error("Blocked.")) });
  assert.equal(p.requests.length, 0);
  assert.equal(p.clicks.list()[0].reason, "Blocked.");
  assert.deepEqual(p.phases(), ["failed"]);
  await p.merge({ first: async () => ({ extra: 1 }) });
  assert.deepEqual(p.requests[0].value, { url: "a", extra: 1 });
});

test("Another tab shows the click and does not send it twice", async () => {
  const shared = browser();
  const [one, two] = [page(kinds, shared), page(kinds, shared)];
  await one.merge({ form: "merge:a", again: { hash: "#x" } });
  assert.equal(label(two, data(1)), "Merging…");
  assert.equal("form" in two.clicks.list()[0], false);
  assert.equal(await two.merge(), false);
  one.requests[0].answer({}, { run: "one", at: 10 });
  await setImmediate();
  assert.equal(label(two, data(9)), "Merged");
  assert.equal(label(two, data(10)), undefined);
  assert.equal(two.rereads(), 1);
  assert.equal(two.requests.length, 0);
});

test("Two clicks of two tabs at the same moment send one request", async () => {
  const shared = browser();
  const [one, two] = [page(kinds, shared), page(kinds, shared)];
  // The message of the first one did not arrive yet.
  two.line.close();
  await one.merge();
  assert.equal(await two.merge(), true);
  assert.equal(two.requests.length, 0);
  assert.deepEqual(two.phases(), []);
});

test("Without an answer, no tab sends it again before it knows the real state", async () => {
  const shared = browser();
  const [one, two] = [page(kinds, shared), page(kinds, shared)];
  await one.merge();
  one.requests[0].refuse(new Answer(503));
  await setImmediate();
  assert.deepEqual([one.phases(), two.phases()], [["checking"], ["checking"]]);
  assert.equal(label(two, data(1)), "Checking…");
  assert.equal(await one.merge(), false);
  assert.equal(await two.merge(), false);
  // A tab that opens now knows it too.
  const three = page(kinds, shared);
  three.line.post({ type: "hello" });
  assert.deepEqual(three.phases(), ["checking"]);
  // An answer from before says nothing.
  two.clicks.arrived(data(5, { asked: 0 }));
  assert.equal(await two.merge(), false);
  two.clicks.arrived(data(6, { asked: two.clicks.asked() }));
  assert.deepEqual(two.phases(), []);
  assert.equal(one.requests.length + two.requests.length, 1);
  assert.equal(await two.merge(), true);
});

test("A refusal that waits for a text is over once the owner confirmed it", async () => {
  const p = page();
  await p.merge();
  p.requests[0].refuse(new Answer(409, "Confirm it.", undefined, "42"));
  await p.merge({ on: ["b#2"] });
  p.requests[1].refuse(new Answer(409, "No."));
  await setImmediate();
  assert.deepEqual(
    p.clicks.list().map((c) => c.confirm),
    ["42", undefined],
  );
  p.clicks.confirmed("7");
  assert.deepEqual(p.phases(), ["failed", "failed"]);
  p.clicks.confirmed("42");
  assert.deepEqual(
    p.clicks.list().map((c) => c.on),
    [["b#2"]],
  );
});

test("A refusal and an answer that is not sure keep the account that is missing", async () => {
  const account: AccountRef = {
    ...{ orchestrator: "paseo", provider: "codex", account: "codex" },
  };
  for (const [status, phase] of [
    [409, "failed"],
    [502, "checking"],
  ] as const) {
    const p = page();
    await p.merge();
    p.requests[0].refuse(
      Object.assign(new Answer(status, "It is not there."), { account }),
    );
    await setImmediate();
    const [click] = p.clicks.list();
    assert.deepEqual([click.phase, click.account], [phase, account]);
  }
});

test("Another tab has no note about a failure", async () => {
  const shared = browser();
  const [one, two] = [page(kinds, shared), page(kinds, shared)];
  await one.merge();
  one.requests[0].refuse(new Answer(409, "No."));
  await setImmediate();
  assert.deepEqual([one.phases(), two.phases()], [["failed"], []]);
  assert.equal(two.rereads(), 1);
});

test("A tab that closes leaves no word for ever, also in a new tab", async () => {
  const shared = browser();
  const [one, two] = [page(kinds, shared), page(kinds, shared)];
  await one.merge();
  const three = page(kinds, shared);
  three.line.post({ type: "hello" });
  assert.deepEqual(three.phases(), ["doing"]);
  // The browser ends its locks and its messages.
  one.line.close();
  one.clicks.leave();
  one.requests[0].refuse(new Error("aborted"));
  await setImmediate();
  assert.deepEqual(one.phases(), ["doing"]);
  await two.pass(1000);
  assert.deepEqual(two.phases(), ["checking"]);
  two.clicks.arrived(data(5, { asked: two.clicks.asked() }));
  assert.deepEqual(two.phases(), []);
  // It came back as it was, so nobody knows how it ended.
  one.clicks.back();
  assert.deepEqual(one.phases(), ["checking"]);
});
