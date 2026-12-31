import "../../testing/setup.ts";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { connect } from "node:net";
import { dirname, join } from "node:path";
import { text } from "node:stream/consumers";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { folder } from "../../testing/folder.ts";
import { databases } from "./databases.fixture.ts";
import { diskHere } from "./disk.ts";
import { computer, linked, startHere, until } from "./helper.fixture.ts";
import { createLink, type Link } from "./link.ts";
import { runHere } from "./run.ts";
import { sshArguments } from "./ssh.ts";

// The real helper with the Python of this computer, and without SSH.

const ran = (link: Link, code: string, more = {}) =>
  link.run({ argv: ["python3", "-c", code], ...more });

test("The remote command is one that no name of a host can change", () => {
  const all = sshArguments("linux");
  assert.deepEqual(all.slice(-3), [
    ...["--", "linux"],
    "exec python3 -I -u -c 'import sys,json;exec(json.loads(sys.stdin.readline()))'",
  ]);
  for (const option of ["StrictHostKeyChecking=yes", "ForwardAgent=no"])
    assert.ok(all.includes(option));
});

test("The helper says what the computer has", async (t) => {
  const { home, link } = await linked(t);
  const there = link.there()!;
  assert.equal(there.home, home);
  assert.ok(there.path.includes("/bin"));
});

test("Files are the same through the helper as on this Mac", async (t) => {
  const { link } = await linked(t);
  const at = realpathSync(folder("helper-files"));
  // A shell would run a part of it.
  const odd = join(at, 'it\'s "$(touch hacked)" `é` 🦆\nline');
  writeFileSync(odd, "héllo");
  mkdirSync(join(at, "folder/in"), { recursive: true });
  symlinkSync(odd, join(at, "link"));
  symlinkSync(join(at, "gone"), join(at, "broken"));
  execFileSync("mkfifo", [join(at, "pipe")]);
  const big = Buffer.alloc(9 * 1024 * 1024 + 7, "0123456789abcdef-");
  writeFileSync(join(at, "big"), big);
  const names = [
    ...["folder", "link", "broken", "pipe", "big", "gone", "big/in"],
  ];
  const places = [odd, ...names.map((name) => join(at, name))];
  for (const follow of [false, true])
    assert.deepEqual(
      await link.disk.infos(places, { follow }),
      await diskHere.infos(places, { follow }),
    );
  for (const place of places) {
    const [there, here] = await Promise.all(
      [link.disk, diskHere].map((disk) =>
        disk.read(place).catch(({ code }) => ({ code })),
      ),
    );
    assert.deepEqual(there, here);
  }
  const part = await link.disk.read(join(at, "big"), { start: 5, limit: 9 });
  assert.deepEqual(part.bytes, big.subarray(5, 14));
  const sorted = async (disk: Link["disk"], recursive: boolean) =>
    (await disk.list(at, { recursive })).sort((a, b) =>
      a.name < b.name ? -1 : 1,
    );
  for (const recursive of [false, true])
    assert.deepEqual(
      await sorted(link.disk, recursive),
      await sorted(diskHere, recursive),
    );
  assert.equal(await link.disk.real(join(at, "link")), odd);
  await assert.rejects(link.disk.real(join(at, "broken")), { code: "ENOENT" });
});

test("A write never replaces a file, and a removal never follows a link", async (t) => {
  const { link } = await linked(t);
  const { disk } = link;
  const at = realpathSync(folder("helper-writes"));
  const file = join(at, "file");
  await disk.write(file, "é\n", 0o600);
  assert.equal(lstatSync(file).mode & 0o777, 0o600);
  await assert.rejects(disk.write(file, "other"), { code: "EEXIST" });
  symlinkSync(join(at, "gone"), join(at, "link"));
  await assert.rejects(disk.write(join(at, "link"), ""), { code: "EEXIST" });
  await disk.append(file, "more");
  assert.equal(readFileSync(file, "utf8"), "é\nmore");
  await disk.makeFolder(join(at, "a/b"));
  await disk.makeFolder(join(at, "a/b"));
  await disk.copy(file, join(at, "a/b/copy"), { wholeSecond: true });
  assert.equal(lstatSync(join(at, "a/b/copy")).mtimeMs % 1000, 0);
  await assert.rejects(link.rename(file, join(at, "a/b/copy")), {
    code: "EEXIST",
  });
  await link.rename(file, join(at, "moved"));
  symlinkSync(join(at, "a"), join(at, "to-a"));
  await disk.remove(join(at, "to-a"));
  assert.ok(existsSync(join(at, "a/b/copy")));
  await disk.remove(join(at, "a"));
  await disk.remove(join(at, "a"));
  assert.ok(!existsSync(join(at, "a")));
  const temp = await disk.makeTemp(at, "ducky-");
  assert.equal(lstatSync(temp).mode & 0o777, 0o700);
});

test("A program ends the same way as on this Mac", async (t) => {
  const { link } = await linked(t);
  const { run } = link;
  const at = realpathSync(folder("helper-runs"));
  const odd = "$(touch hacked) `x` 'é' \"🦆\"\n";
  const said = await run({
    argv: [
      "python3",
      ...[
        "-c",
        "import os,sys;print(sys.argv[1:],os.getcwd(),os.environ['A'])",
      ],
      odd,
    ],
    cwd: at,
    set: { A: odd },
  });
  const here = await runHere({
    argv: [
      "python3",
      ...[
        "-c",
        "import os,sys;print(sys.argv[1:],os.getcwd(),os.environ['A'])",
      ],
      odd,
    ],
    cwd: at,
    set: { A: odd },
  });
  assert.deepEqual(said, here);
  assert.ok(!existsSync(join(at, "hacked")));
  const echo = "import sys;sys.stdout.write(sys.stdin.read())";
  const long = "é".repeat(300_000);
  assert.equal((await ran(link, echo, { stdin: long })).stdout, long);
  await assert.rejects(
    ran(link, "import sys;print('out');sys.stderr.write('why');sys.exit(3)"),
    { code: 3, stdout: "out\n", stderr: "why", killed: false },
  );
  await assert.rejects(run({ argv: ["not-there"] }), { code: "ENOENT" });
  await assert.rejects(ran(link, "print('x'*5000)", { most: 1000 }), {
    code: "ERR_CHILD_PROCESS_STDIO_MAXBUFFER",
  });
  await assert.rejects(
    ran(link, "import time;time.sleep(30)", { timeout: 200 }),
    { killed: true, code: null },
  );
  const git =
    "import os;print([k for k in os.environ if k.startswith('GIT_')])";
  const plain = { set: { GIT_X: "1" }, plain: true };
  assert.equal((await ran(link, git, plain)).stdout, "['GIT_X']\n");
});

test("A cancelled command stops with the programs that it started", async (t) => {
  const { link } = await linked(t);
  const file = join(folder("helper-cancel"), "pid");
  const stop = new AbortController();
  const command = ran(
    link,
    "import subprocess,sys,time;p=subprocess.Popen(['sleep','60']);open(sys.argv[0]+'','a') if 0 else None;open(" +
      JSON.stringify(file) +
      ",'w').write(str(p.pid));time.sleep(60)",
    { signal: stop.signal },
  );
  await until(
    () => existsSync(file) && readFileSync(file, "utf8"),
    "the command runs",
  );
  stop.abort();
  await assert.rejects(command, { name: "AbortError" });
  const pid = Number(readFileSync(file, "utf8"));
  await until(() => {
    try {
      process.kill(pid, 0);
      return false;
    } catch {
      return true;
    }
  }, "the inner program stops");
});

test("At most 16 commands run at once, and files do not wait for them", async (t) => {
  const { link } = await linked(t);
  const at = folder("helper-many");
  const code = `import os,time
os.mkdir(${JSON.stringify(at)}+'/'+str(os.getpid()))
while not os.path.exists(${JSON.stringify(at)}+'/go'): time.sleep(0.02)`;
  const all = Array.from({ length: 20 }, () => ran(link, code));
  const count = async () => (await link.disk.list(at)).length;
  while ((await count()) < 16) await new Promise((r) => setTimeout(r, 20));
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(await count(), 16);
  writeFileSync(join(at, "go"), "");
  await Promise.all(all);
  assert.equal(await count(), 21);
});

test("A database is only read", async (t) => {
  const { link } = await linked(t);
  const path = join(folder("helper-query"), "a.db");
  await assert.rejects(link.query(path, "SELECT 1"), { code: "ENOENT" });
  assert.ok(!existsSync(path));
  const db = new DatabaseSync(path);
  db.exec("CREATE TABLE a (x TEXT, y INTEGER); INSERT INTO a VALUES ('é', 1)");
  db.close();
  assert.deepEqual(await link.query(path, "SELECT * FROM a WHERE y=?", [1]), [
    { x: "é", y: 1 },
  ]);
  await assert.rejects(link.query(path, "DELETE FROM a"), { code: "EPERM" });
  await assert.rejects(link.query(path, "SELECT * FROM b"), {
    code: "ESQLITE",
  });
});

test("A database is read without a trace through the helper", async (t) => {
  const { link } = await linked(t);
  await databases(link.disk);
});

test("An agent reaches Ducky through a socket that only its account opens", async (t) => {
  let count = 0;
  const { home, link } = await linked(t, {
    connected(stream: import("node:stream").Duplex) {
      // The second one breaks.
      if (++count === 2) return stream.destroy();
      stream.on("data", (data) => stream.write(String(data).toUpperCase()));
      stream.on("end", () => stream.end("bye"));
    },
  });
  const { keys, socket } = link.there()!;
  const at = join(home, ".ducky-agents");
  assert.equal(socket, join(at, computer, "ducky.sock"));
  for (const path of [at, join(at, computer), keys])
    assert.equal(lstatSync(path).mode & 0o777, 0o700);
  assert.equal(lstatSync(socket).mode & 0o777, 0o600);
  // The system refuses a long path, and that of a test is long.
  const before = process.cwd();
  process.chdir(dirname(socket));
  t.after(() => process.chdir(before));
  const say = (words: string) => {
    const stream = connect("ducky.sock");
    stream.end(words);
    return text(stream);
  };
  const long = "a".repeat(200_000);
  assert.equal(await say(long), long.toUpperCase() + "bye");
  assert.equal(await say("hello").catch(() => ""), "");
  assert.equal(await say("again"), "AGAINbye");
  link.close();
  await until(() => !existsSync(socket), "the socket goes");
});

test("The helper refuses a folder that others can open", async (t) => {
  const home = realpathSync(folder("home"));
  mkdirSync(join(home, ".ducky-agents"));
  chmodSync(join(home, ".ducky-agents"), 0o755);
  const link = createLink(
    ...([computer, "linux"] as const),
    { changed() {}, connected() {} },
    () => startHere(home),
  );
  t.after(() => link.close());
  await until(() => link.state().kind === "away", "away");
});

test("A command that runs still ends after the connection is lost", async (t) => {
  const { link } = await linked(t);
  const file = join(folder("helper-lost"), "done");
  const at = JSON.stringify(file);
  const command = ran(
    link,
    `import time;open(${at}+'0','w');time.sleep(1);open(${at},'w')`,
  );
  await until(() => existsSync(file + "0"), "the command runs");
  link.close();
  await assert.rejects(command, { name: "Error", computer });
  await until(() => existsSync(file), "the command ends");
});

test("A small question does not wait for slow files", async (t) => {
  const { link } = await linked(t);
  const path = join(realpathSync(folder("helper-busy")), "a.sqlite");
  const db = new DatabaseSync(path);
  t.after(() => db.close());
  db.exec("CREATE TABLE a (b); BEGIN EXCLUSIVE");
  let ended = 0;
  // As many as the helper reads together. Each waits for the lock.
  const all = Array.from({ length: 16 }, () =>
    link.query(path, "SELECT b FROM a").finally(() => ended++),
  );
  assert.ok((await link.pulse())!.ms < 1000);
  assert.equal(ended, 0);
  db.exec("COMMIT");
  await Promise.all(all);
});
