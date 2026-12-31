import "../../testing/setup.ts";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { test, type TestContext } from "node:test";
import { waits } from "../sources/cache.ts";
import { isAway, isSlow } from "./away.ts";
import { createLink, defaults, type LinkState } from "./link.ts";
import { listing, type Part, type SlowQuestion } from "./slow-log.ts";
import { reasonIn, type Child } from "./ssh.ts";

const computer = "computer-1a2b3c4d";

type Asked = { id: number; op: string; args: Record<string, unknown> };

// The other end of a connection, which answers only what a test wants.
class Far extends EventEmitter {
  readonly stdin = new PassThrough();
  readonly stdout = new PassThrough();
  readonly stderr = new PassThrough();
  readonly asked: Asked[] = [];
  readonly lines: string[] = [];
  killed = false;
  constructor(greets: boolean) {
    super();
    let rest = "";
    this.stdin.on("data", (data) => {
      const lines = (rest + data).split("\n");
      rest = lines.pop()!;
      for (const line of lines) {
        this.lines.push(line);
        const message = JSON.parse(line);
        if (!message.op) continue;
        if (greets && message.op === "hello")
          this.say(message.id, {
            ...{ home: "/home", platform: "linux", path: "/bin" },
          });
        else if (greets && message.op === "listen")
          this.say(message.id, { socket: "/s", keys: "/k" });
        else this.asked.push(message);
      }
    });
  }
  kill() {
    return (this.killed = true);
  }
  say(id: number, ok: unknown) {
    this.stdout.write(JSON.stringify({ id, ok }) + "\n");
  }
  end(code: number, why = "") {
    this.stderr.write(why);
    setImmediate(() => this.emit("close", code));
  }
}

const settle = () => new Promise((r) => setTimeout(r, 15));

function link(t: TestContext, times = {}, greets = () => true) {
  const fars: Far[] = [];
  const states: LinkState[] = [];
  const slow: SlowQuestion[] = [];
  const it = createLink(
    ...([computer, "linux"] as const),
    {
      changed: () => states.push(it.state()),
      connected() {},
      slow: (question) => slow.push(question),
    },
    () => {
      fars.push(new Far(greets()));
      return fars.at(-1)! as unknown as Child;
    },
    { ...defaults, retries: [0.02], ...times },
  );
  t.after(() => it.close());
  return { it, fars, slow, states };
}

const away = (error: unknown) => isAway(error);

test("A question before the first answer of a computer fails at once", async (t) => {
  const { it } = link(t, {}, () => false);
  assert.equal(it.state().kind, "connecting");
  await assert.rejects(it.disk.infos(["/a"]), away);
});

test("A lost connection comes back, and no question is sent twice", async (t) => {
  const { it, fars, states } = link(t);
  await settle();
  const lost = it.disk.write("/a", "x");
  await settle();
  assert.equal(fars[0].asked.length, 1);
  fars[0].end(255, "Connection timed out");
  await assert.rejects(lost, away);
  assert.equal(it.state().reason, "unreachable");
  await assert.rejects(it.disk.write("/a", "x"), away);
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(it.state().kind, "ready");
  assert.equal(fars.length, 2);
  assert.deepEqual(fars[1].asked, []);
  assert.deepEqual(
    states.map(({ kind }) => kind),
    ["ready", "away", "ready"],
  );
});

test("An answer that comes too late changes nothing", async (t) => {
  const { it, fars } = link(t);
  await settle();
  const page = waits.run({}, () => it.disk.real("/a"));
  const slow = it.disk.real("/b");
  await settle();
  const [first, second] = fars[0].asked;
  await assert.rejects(page, away);
  // The connection is good, so the others go on.
  assert.equal(it.state().kind, "ready");
  fars[0].say(first.id, "/late");
  fars[0].stdout.write("Welcome to this computer\n{}\n[1]\n");
  fars[0].say(second.id, "/real");
  assert.equal(await slow, "/real");
});

// What goes through the streams, without a timer.
const passes = async () => {
  for (let i = 0; i < 5; i++) await new Promise(setImmediate);
};

test("A question over its limit reports its part, then its late answer", async (t) => {
  const { it, fars, slow } = link(t);
  await settle();
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const open = new Set<{ part: Part }>();
  const page = waits.run({}, () =>
    listing.run(open, () => it.run({ argv: ["git", "status"] })),
  );
  const refused = assert.rejects(page, away);
  assert.deepEqual([...open], [{ part: "Git" }]);
  t.mock.timers.tick(3000);
  await refused;
  assert.equal(open.size, 0);
  await passes();
  const [git, pulse] = fars[0].asked;
  assert.deepEqual([pulse.op, pulse.args], ["ping", {}]);
  t.mock.timers.tick(200);
  // The late answer comes first, and its line is still the second one.
  fars[0].say(git.id, {});
  await passes();
  assert.equal(slow.length, 0);
  t.mock.timers.tick(100);
  fars[0].say(pulse.id, null);
  fars[0].say(git.id, {});
  await passes();
  const { load, pulse: took, ...first } = slow[0];
  assert.equal(typeof load, "number");
  // The time that the test itself needed is not in it.
  assert.equal(took!.ms + took!.busy, 300);
  assert.deepEqual(first, { part: "Git", ms: 3000, behind: took!.busy });
  assert.deepEqual(slow.slice(1), [{ part: "Git", ms: 3200, answered: true }]);
});

test("A small question without an answer ends, and reports nothing about itself", async (t) => {
  const { it, fars, slow } = link(t);
  await settle();
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const open = new Set<{ part: Part }>();
  // Neither the limit of a page nor the list that is read is for it.
  const pulse = waits.run({}, () => listing.run(open, () => it.pulse()));
  assert.equal(open.size, 0);
  let isOver = false;
  void pulse.then(() => (isOver = true));
  t.mock.timers.tick(4999);
  await passes();
  assert.equal(isOver, false);
  t.mock.timers.tick(1);
  const { busy, isOver: isLate, ms } = (await pulse)!;
  assert.deepEqual([ms + busy, isLate], [5000, true]);
  await passes();
  assert.equal(fars[0].asked.length, 1);
  assert.equal(slow.length, 0);
});

test("A question at its limit is slow, and one of a lost connection is away", async (t) => {
  const { it, fars } = link(t, { page: 10, retries: [60] });
  await settle();
  const late = await waits
    .run({}, () => it.disk.real("/a"))
    .catch((error: unknown) => error);
  const lost = it.disk.real("/b").catch((error: unknown) => error);
  await passes();
  fars[0].end(255);
  assert.deepEqual([isAway(late), isSlow(late)], [true, true]);
  assert.deepEqual([isAway(await lost), isSlow(await lost)], [true, false]);
});

test("A command of a page that is stopped at its limit gives no second line", async (t) => {
  const { it, fars, slow } = link(t, { page: 10 });
  await settle();
  const output = { code: null, stdout: "", stderr: "", signal: "SIGTERM" };
  for (const killed of [true, undefined]) {
    slow.length = fars[0].asked.length = 0;
    await assert.rejects(
      waits.run({}, () => it.run({ argv: ["paseo"], timeout: 10_000 })),
      away,
    );
    await passes();
    const [command, ping] = fars[0].asked;
    fars[0].say(ping.id, null);
    fars[0].say(command.id, { ...output, killed });
    await passes();
    assert.deepEqual(
      slow.map((s) => s.answered),
      killed ? [undefined] : [undefined, true],
    );
  }
});

test("Questions that are late together share one small question", async (t) => {
  const { it, fars, slow } = link(t, { page: 20 });
  await settle();
  const all = ["/a", "/b", "/c"].map((path) =>
    assert.rejects(
      waits.run({}, () => it.disk.real(path)),
      away,
    ),
  );
  await Promise.all(all);
  await passes();
  const pings = () => fars[0].asked.filter((a) => a.op === "ping");
  assert.equal(pings().length, 1);
  fars[0].say(pings()[0].id, null);
  await passes();
  assert.equal(slow.length, 3);
  void it.pulse();
  await passes();
  assert.equal(pings().length, 2);
});

test("What Ducky itself does meanwhile is not the time of SSH", async (t) => {
  const { it, fars } = link(t);
  await settle();
  const pulse = it.pulse();
  await passes();
  const end = Date.now() + 300;
  while (Date.now() < end);
  fars[0].say(fars[0].asked[0].id, null);
  const { busy, ms } = (await pulse)!;
  assert.ok(busy >= 290 && ms < 150, `${busy} and ${ms}`);
});

test("A connection that is lost during the small question is not a slow one", async (t) => {
  let greets = true;
  const { it, fars } = link(t, {}, () => greets);
  await settle();
  const pulse = it.pulse();
  greets = false;
  fars[0].end(255);
  assert.equal(await pulse, undefined);
  while (fars.length < 2) await settle();
  // The new one is not ready.
  assert.equal(await it.pulse(), undefined);
  await passes();
  assert.ok(fars[1].asked.every((a) => a.op !== "ping"));
});

test("A command that the other computer stops at its limit is in the log", async (t) => {
  const { it, fars, slow } = link(t);
  await settle();
  const command = it.run({ argv: ["paseo"], timeout: 10_000 });
  await settle();
  const output = { code: null, stdout: "", stderr: "", signal: "SIGTERM" };
  fars[0].say(fars[0].asked[0].id, { ...output, killed: true });
  await assert.rejects(command, { killed: true });
  await passes();
  fars[0].say(fars[0].asked[1].id, null);
  await passes();
  assert.deepEqual(
    slow.map((s) => [s.part, s.answered]),
    [["agent tool", undefined]],
  );
  const failing = it.run({ argv: ["paseo"], timeout: 10_000 });
  await settle();
  fars[0].say(fars[0].asked[2].id, { ...output, code: 1 });
  await assert.rejects(failing, { killed: false });
  await passes();
  // It asked nothing more.
  assert.equal(fars[0].asked.length, 3);
  assert.equal(slow.length, 1);
});

test("A late question of a connection that is lost has no second line", async (t) => {
  const { it, fars, slow } = link(t, { retries: [0] });
  await settle();
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const refused = assert.rejects(
    waits.run({}, () => it.disk.real("/a")),
    away,
  );
  t.mock.timers.tick(3000);
  await refused;
  await passes();
  const { id } = fars[0].asked[0];
  fars[0].end(255);
  await passes();
  assert.equal(await it.pulse(), undefined);
  t.mock.timers.tick(1);
  await passes();
  fars[1].say(id, "/late");
  await passes();
  assert.deepEqual(
    slow.map((s) => [s.part, s.pulse, s.answered]),
    [["files", undefined, undefined]],
  );
});

test("A page that waits too long does not cut a new connection", async (t) => {
  let greets = false;
  const { it, fars } = link(
    ...([t, { retries: [60], page: 10, begins: 5000 }, () => greets] as const),
  );
  fars[0].end(255);
  await settle();
  waits.run({}, () => it.again());
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(fars.length, 2);
  assert.equal(fars[1].killed, false);
  greets = true;
});

test("A computer that never begins is away", async (t) => {
  const { it, fars } = link(t, { begins: 20, retries: [60] }, () => false);
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(it.state().kind, "away");
  assert.ok(fars[0].killed);
});

test("A cancelled question tells the computer", async (t) => {
  const { it, fars } = link(t);
  await settle();
  const stop = new AbortController();
  const command = it.run({ argv: ["sleep"], signal: stop.signal });
  await settle();
  stop.abort();
  await assert.rejects(command, { name: "AbortError" });
  await settle();
  const { id } = fars[0].asked[0];
  assert.equal(fars[0].lines.at(-1), JSON.stringify({ cancel: id }));
});

test("What goes to the computer has only ASCII", async (t) => {
  const { it, fars } = link(t);
  await settle();
  void it.disk.real("/é🦆").catch(() => {});
  await settle();
  assert.match(fars[0].lines.at(-1)!, /^[\x20-\x7e]*$/);
  assert.equal(fars[0].asked[0].args.path, "/é🦆");
});

test("A file that changes while it is read is not mixed", async (t) => {
  const { it, fars } = link(t);
  await settle();
  const file = it.disk.read("/a");
  const answer = (mtime: string) => {
    const { id } = fars[0].asked.at(-1)!;
    const bytes = Buffer.alloc(4 << 20).toString("base64");
    const about = { kind: "file", size: 8 << 20, mode: 0, ctime: "1" };
    fars[0].say(id, { ...about, mtime, bytes });
  };
  await settle();
  answer("1");
  while (fars[0].asked.length < 2) await settle();
  answer("2");
  await assert.rejects(file, { code: "EAGAIN" });
});

test("The failure of SSH gives a reason", () => {
  const cases: [number, string, string][] = [
    [255, "Host key verification failed.", "host-key"],
    [255, "me@linux: Permission denied (publickey).", "sign-in"],
    [255, "ssh: Could not resolve hostname linux", "unreachable"],
    [
      255,
      "ssh: connect to host linux port 22: Connection refused",
      "unreachable",
    ],
    [127, "sh: 1: exec: python3: not found", "python"],
    [255, "", "silent"],
  ];
  for (const [code, said, reason] of cases)
    assert.equal(reasonIn(code, said), reason);
});

test("Without Python the computer is not away", async (t) => {
  const { it, fars } = link(t, { retries: [60] }, () => false);
  fars[0].end(127, "sh: 1: exec: python3: not found");
  await settle();
  assert.deepEqual([it.state().kind, it.state().reason], ["missing", "python"]);
});
