import "../../testing/setup.ts";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { test, type TestContext } from "node:test";
import { waits } from "../sources/cache.ts";
import { isAway } from "./away.ts";
import { createLink, defaults, type LinkState } from "./link.ts";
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
            commands: [],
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
  const it = createLink(
    ...([computer, "linux", []] as const),
    { changed: () => states.push(it.state()), connected() {} },
    () => {
      fars.push(new Far(greets()));
      return fars.at(-1)! as unknown as Child;
    },
    { ...defaults, retries: [0.02], ...times },
  );
  t.after(() => it.close());
  return { it, fars, states };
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
