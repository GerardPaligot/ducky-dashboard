import "../testing/setup.ts";
import { folder } from "../testing/folder.ts";
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import {
  appendFileSync,
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:net";
import { once } from "node:events";
import { basename, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";

import {
  gitId,
  isReady,
  lockBuild,
  lockReleases,
  readProgress,
  releaseDate,
  writeProgress,
} from "../server/storage/release.ts";
import { openStores } from "../server/storage/index.ts";
import { mainAnswer } from "../server/fixture.ts";

const script = fileURLToPath(new URL("release.mjs", import.meta.url));
// The repository that the owner chooses instead of the one of package.json.
const other = "sample/ducky";
const setup = fileURLToPath(new URL("mac-services.mjs", import.meta.url));

// A small app, a home folder and a launchctl that starts the app from them.
// Its npm does what a release needs without starting Node, unless `realNpm` is set.
// `wait` is the longest wait for a launch or a preparation, in seconds.
// `limit` is the one of a preparation.
async function world(
  t: TestContext,
  { realNpm = false, wait = 3, limit = 60 } = {},
) {
  const root = folder("release");
  const home = join(root, "home");
  const app = join(root, "app");
  const bin = join(root, "bin");
  const agents = join(home, "Library", "LaunchAgents");
  for (const path of [app, bin, agents]) mkdirSync(path, { recursive: true });
  const probe = createServer().listen(0, "127.0.0.1");
  await once(probe, "listening");
  const { port } = probe.address() as { port: number };
  probe.close();
  const live = join(home, ".ducky");
  const serverLog = join(root, "server.log");
  const plist = (folder: string, log = serverLog) =>
    writeFileSync(
      join(agents, "local.ducky.server.plist"),
      `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>WorkingDirectory</key><string>${folder}</string>
${log && `<key>StandardErrorPath</key><string>${log}</string>`}
<key>EnvironmentVariables</key><dict><key>DUCKY_PORT</key><string>${port}</string></dict>
</dict></plist>`,
    );
  plist(join(live, "current"));
  const pid = join(root, "pid");
  // Like the service, it starts the app again whenever it stops.
  const keeper = join(root, "keeper");
  const starts = join(root, "starts");
  writeFileSync(
    keeper + ".sh",
    `trap 'kill $(jobs -p) 2>/dev/null; exit' TERM
while :; do
  node server.mjs ${port} &
  echo $! >${pid}
  wait $!
  sleep 0.1
done
`,
  );
  writeFileSync(
    join(bin, "launchctl"),
    `#!/bin/sh
case $1 in
  print)
    [ -f ${pid} ] || exit 1
    kill -0 $(cat ${pid}) 2>/dev/null && printf '\\tpid = %s\\n' $(cat ${pid})
    exit 0 ;;
  bootout)
    [ -f ${pid} ] || exit 1
    kill $(cat ${keeper}) 2>/dev/null
    while kill -0 $(cat ${keeper}) 2>/dev/null; do sleep 0.05; done
    rm -f ${pid} ;;
  bootstrap)
    cd ${live}/current && readlink ${live}/current >>${starts} || exit 1
    sh ${keeper}.sh >>${serverLog} 2>&1 &
    echo $! >${keeper}
    while [ ! -s ${pid} ]; do sleep 0.05; done ;;
esac
`,
  );
  chmodSync(join(bin, "launchctl"), 0o755);
  // GitHub sends the answer in main.json, and the files of a commit in a folder.
  const answer = join(root, "main.json");
  writeFileSync(
    join(bin, "gh"),
    `#!/bin/sh
case "$*" in
  *"owner=${other.split("/")[0]}"*) cat ${answer}.other; exit ;;
esac
case "$2" in
  graphql) cat ${answer} ;;
  */tarball/*)
    echo "\${2%/tarball/*}" >>${root}/downloads
    [ -e ${root}/silent ] && exec sleep 300
    git -C ${app} archive --prefix=sample/ --format=tar.gz "\${2##*/}" ;;
  *) exit 1 ;;
esac
`,
  );
  chmodSync(join(bin, "gh"), 0o755);
  const npmCalls = join(root, "npm-calls");
  if (!realNpm) {
    writeFileSync(
      join(bin, "npm"),
      `#!/bin/sh
case $1 in run) echo "run $2" ;; *) echo "$1" ;; esac >>${npmCalls}
case "$1 $2" in
  "ci "*) echo installed; [ -f package-lock.json ] ;;
  "run check" | "run build") sh -c "$(plutil -extract "scripts.$2" raw -o - package.json)" ;;
  "prune "*) ;;
  *) exit 1 ;;
esac
`,
    );
    chmodSync(join(bin, "npm"), 0o755);
  }
  const scripts: { stop: () => void; ended: Promise<unknown> }[] = [];
  t.after(async () => {
    // A failed test can leave them. They need the false commands until they end.
    for (const { stop } of scripts) stop();
    await Promise.all(scripts.map(({ ended }) => ended));
    spawnSync(join(bin, "launchctl"), ["bootout"]);
    rmSync(root, { recursive: true });
  });
  const env = {
    ...process.env,
    HOME: home,
    PATH: bin + ":" + process.env.PATH,
    DUCKY_RELEASE_SECONDS: "3",
    DUCKY_RELEASE_WAIT_SECONDS: String(wait),
    DUCKY_PREPARE_SECONDS: String(limit),
    // For the setup.
    DUCKY_REPOSITORY: app,
    DUCKY_PORT: String(port),
  };
  const git = (...args: string[]) =>
    execFileSync(
      "git",
      ["-c", "user.name=Test", "-c", "user.email=test@example.com", ...args],
      { cwd: app, encoding: "utf8", stdio: "pipe" },
    ).trim();
  git("init", "-q");
  const write = (
    version: string,
    {
      check = "true",
      build = "true",
      lockFile = true,
      snapshot = 200,
      // How long it takes to start, or to stop when it is broken, in milliseconds.
      delay = 0,
      broken = false,
      format = 1,
      sending = 0,
      services = "",
      gateway = "gateway",
    } = {},
  ) => {
    mkdirSync(join(app, "deploy/gateway"), { recursive: true });
    writeFileSync(join(app, "deploy/mac-services.mjs"), services);
    writeFileSync(join(app, "deploy/gateway/gateway.conf"), gateway);
    const page = `${build} && mkdir -p dist && cp page.html dist/index.html`;
    writeFileSync(
      join(app, "package.json"),
      JSON.stringify({
        name: "app",
        version: "1.0.0",
        scripts: { check: `${check} && ${page}`, build: page },
      }),
    );
    rmSync(join(app, "package-lock.json"), { force: true });
    if (lockFile)
      writeFileSync(
        join(app, "package-lock.json"),
        JSON.stringify({
          name: "app",
          version: "1.0.0",
          lockfileVersion: 3,
          packages: { "": { name: "app", version: "1.0.0" } },
        }),
      );
    writeFileSync(join(app, "page.html"), version);
    writeFileSync(
      join(app, "server.mjs"),
      `import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
await new Promise((resolve) => setTimeout(resolve, ${delay}));
if (${broken}) throw Error("broken");
const db = new DatabaseSync(process.env.HOME + "/.ducky/projects.sqlite");
const { user_version } = db.prepare("PRAGMA user_version").get();
if (user_version > ${format}) throw Error("This database is newer.");
db.exec("PRAGMA user_version = ${format}; CREATE TABLE IF NOT EXISTS note (value TEXT)");
createServer((req, res) => {
  if (req.url === "/api/snapshot") res.statusCode = ${snapshot};
  if (req.url === "/api/update") return res.end('{"sending":${sending}}');
  res.end(readFileSync("dist/index.html"));
}).listen(process.argv[2], "127.0.0.1");`,
    );
  };
  const commit = (...args: Parameters<typeof write>) => {
    write(...args);
    git("add", "-A");
    git("commit", "-q", "-m", args[0]);
    return git("rev-parse", "HEAD");
  };
  let last: ReturnType<typeof spawn> | undefined;
  const start = async (file: string, args: string[]) => {
    // Its own group, as for the server, so a test can kill all of it.
    const options = { cwd: app, env, detached: true };
    const child = spawn(process.execPath, [file, ...args], options);
    last = child;
    scripts.push({
      stop() {
        try {
          process.kill(-child.pid!, "SIGKILL");
        } catch {
          // It ended.
        }
      },
      ended: once(child, "exit"),
    });
    let text = "";
    for (const stream of [child.stdout, child.stderr])
      stream.on("data", (part) => (text += part));
    const [status] = await once(child, "close");
    return { ok: status === 0, text };
  };
  const run = (...args: string[]) => start(script, args);
  const release = async (...args: Parameters<typeof write>) => {
    const id = commit(...args);
    const done = await run("local");
    assert.ok(done.ok, done.text);
    return id;
  };
  // The commits of main, newest first, with the result of their CI.
  type Published = [string, string | null][];
  const publishAt = (file: string, commits: Published) =>
    writeFileSync(
      file,
      JSON.stringify(
        mainAnswer(
          commits.map(([oid, state]) => ({
            oid,
            state,
            services: git("rev-parse", oid + ":deploy/mac-services.mjs"),
            gateway: git("rev-parse", oid + ":deploy/gateway"),
          })),
        ),
      ),
    );
  const publish = (...commits: Published) => publishAt(answer, commits);
  const facts = (commit: string) => {
    const place = ["releases", "ready"].find((name) =>
      existsSync(join(live, name, commit)),
    )!;
    return JSON.parse(
      readFileSync(join(live, place, commit, "release.json"), "utf8"),
    );
  };
  return {
    app,
    write,
    // Its commits, which have nothing in common with the others.
    publishOther: (...commits: Published) =>
      publishAt(answer + ".other", commits),
    alone: (...args: Parameters<typeof write>) => {
      git("checkout", "-q", "--orphan", "other-" + args[0]);
      return commit(...args);
    },
    settings: (value: unknown) =>
      writeFileSync(join(live, "settings.json"), JSON.stringify(value)),
    facts,
    // The repositories whose files were downloaded.
    downloads: () =>
      readFileSync(join(root, "downloads"), "utf8").trim().split("\n"),
    commit,
    run,
    setup: () => start(setup, ["https://ducky.example.com", "user@server"]),
    release,
    publish,
    plist,
    git,
    link: (name: string, commit: string) => {
      rmSync(join(live, name));
      symlinkSync(join("releases", commit), join(live, name));
    },
    interrupt: () => last?.kill("SIGINT"),
    kill: () => process.kill(-last!.pid!, "SIGKILL"),
    report: (commit: string, step: "restart") =>
      writeProgress(live, commit, step),
    lock: () => lockReleases(live),
    lockBuild: () => lockBuild(live),
    progress: () => readProgress(live),
    log: join(live, "update.log"),
    failures: () =>
      readFileSync(join(live, "update.log"), "utf8")
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line)),
    serverLog,
    // What npm was asked for since the last call.
    npm() {
      const calls = existsSync(npmCalls) ? readFileSync(npmCalls, "utf8") : "";
      rmSync(npmCalls, { force: true });
      return calls.split("\n").filter(Boolean);
    },
    // A build that says that it began, and then waits for `finish`.
    slow: (then = "true") =>
      `echo $$ >${root}/building; while [ -d ${root} ] && [ ! -e ${root}/finish ]; do sleep 0.05; done; ${then}`,
    building: () => until(() => existsSync(join(root, "building"))),
    stopped: () =>
      until(() => {
        try {
          return !process.kill(
            Number(readFileSync(join(root, "building"), "utf8")),
            0,
          );
        } catch {
          return true;
        }
      }),
    finish: () => writeFileSync(join(root, "finish"), ""),
    // GitHub does not answer the next downloads.
    silence: () => writeFileSync(join(root, "silent"), ""),
    // Fails the first time only.
    once: `! mkdir ${root}/failed 2>/dev/null`,
    dbPath: join(live, "projects.sqlite"),
    date: (commit: string) => releaseDate(live, commit),
    page: async () => (await fetch(`http://127.0.0.1:${port}/`)).text(),
    linked: (name: string) =>
      existsSync(join(live, name)) && basename(readlinkSync(join(live, name))),
    kept: () => readdirSync(join(live, "releases")).sort(),
    // Also what a stopped build left.
    ready: () => readdirSync(join(live, "ready")).sort(),
    copies: () => readdirSync(join(live, "backups")).sort(),
    // The releases that the service started, the first one first.
    starts: () =>
      readFileSync(starts, "utf8")
        .trim()
        .split("\n")
        .map((path) => basename(path)),
    sql: (text: string) => {
      const db = new DatabaseSync(join(live, "projects.sqlite"));
      try {
        return db.prepare(text).all();
      } finally {
        db.close();
      }
    },
  };
}

const until = async (done: () => boolean) => {
  const end = Date.now() + 60_000;
  while (!done()) {
    if (Date.now() > end) throw Error("Never true: " + done);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
};

const skip = process.platform !== "darwin" && "plutil exists only on macOS";
// Each test waits for its own processes, so they can share the time.
describe("release", { concurrency: 8, skip }, () => {
  test("A release with the real npm serves a commit, whatever happens later in the workspace", async (t) => {
    const f = await world(t, { realNpm: true });
    const one = await f.release("one");
    assert.equal(await f.page(), "one");
    f.write("draft");
    assert.equal(await f.page(), "one");
    const refused = await f.run("local");
    assert.equal(refused.ok, false);
    assert.match(refused.text, /Commit/);
    assert.equal(await f.page(), "one");
    assert.deepEqual(f.kept(), [one]);
  });

  test("A commit that fails its checks never replaces the live one", async (t) => {
    const f = await world(t);
    const one = await f.release("one");
    assert.deepEqual(f.npm(), ["ci", "run check", "prune"]);
    const two = f.commit("two", {
      check: `for i in $(seq 30); do printf "\\033[31mline $i\\033[0m%0600d\\n" 0; done;
echo "Failed test: a.test.ts · first"; echo "Failed test: b.test.ts · second"; false`,
    });
    const failed = await f.run("local");
    assert.equal(failed.ok, false);
    assert.match(failed.text, /line 1\b/);
    assert.deepEqual(f.npm(), ["ci", "run check"]);
    assert.equal(await f.page(), "one");
    assert.deepEqual(f.kept(), [one]);
    assert.deepEqual(f.ready(), []);
    const { message, during } = f.progress()!;
    assert.equal(during, "check");
    assert.equal(
      message,
      `The checks or the build failed for ${two.slice(0, 7)}. Nothing changed.`,
    );

    // The next update keeps the reason.
    f.publish([f.commit("three"), "SUCCESS"]);
    assert.ok((await f.run()).ok);
    const [{ step, output, tests }, ...more] = f.failures();
    assert.deepEqual(more, []);
    assert.equal(step, "check");
    assert.deepEqual(tests, ["a.test.ts · first", "b.test.ts · second"]);
    assert.equal(output.length, 20);
    assert.match(output[0], /^line 110+$/);
    assert.match(output[19], /^line 300+$/);
    assert.equal(output[19].length, 500);
  });

  test("The log and the page have the step that failed", async (t) => {
    const f = await world(t);
    const one = await f.release("one");
    const steps = [
      ["download", "f".repeat(40), /fatal/],
      ["install", f.commit("two", { lockFile: false }), /^installed$/],
      [
        "check",
        f.commit("three", { build: "echo private; false" }),
        /^private$/,
      ],
    ] as const;
    for (const [step, commit, printed] of steps) {
      // A preparation says it only in the log.
      const before = f.progress();
      assert.equal((await f.run("prepare", commit)).ok, false);
      assert.deepEqual(f.progress(), before);
      assert.deepEqual(f.ready(), []);
      assert.equal((await f.run("update", commit)).ok, false);
      const { message, ...run } = f.progress()!;
      assert.deepEqual([run.step, run.during], ["failed", step]);
      assert.doesNotMatch(message!, /private|fatal/);
      if (step === "check") assert.match(message!, /^The build failed for/);
      const lines = f.failures().slice(-2);
      assert.deepEqual(
        lines.map((line) => [line.command, line.commit, line.step]),
        [
          ["prepare", commit, step],
          ["update", commit, step],
        ],
      );
      for (const { output } of lines) assert.match(output.join("\n"), printed);
    }
    assert.deepEqual(f.kept(), [one]);
  });

  test("An update of a version that is ready only restarts", async (t) => {
    const f = await world(t);
    const one = await f.release("one");
    f.npm();
    const before = f.progress();
    const two = f.commit("two", {
      build: "ps -o nice= -p $$ >nice",
      check: "false",
    });
    assert.ok((await f.run("prepare", two, "2026-01-02T10:00:00Z")).ok);
    assert.deepEqual(f.npm(), ["ci", "run build", "prune"]);
    assert.deepEqual(f.progress(), before);
    assert.deepEqual([f.kept(), f.ready()], [[one], [two]]);
    assert.equal(await f.page(), "one");
    const nice = join(f.app, "../home/.ducky/ready", two, "nice");
    assert.equal(readFileSync(nice, "utf8").trim(), "19");
    // It is not prepared twice.
    assert.ok((await f.run("prepare", two)).ok);

    assert.ok((await f.run("update", two)).ok);
    assert.deepEqual(f.npm(), []);
    assert.equal(await f.page(), "two");
    assert.equal(f.date(two), "2026-01-02T10:00:00Z");
    assert.deepEqual([f.kept(), f.ready()], [[one, two].sort(), []]);
  });

  for (const works of [true, false])
    test(`An update during a preparation that ${works ? "works uses it" : "fails does the steps itself"}`, async (t) => {
      const f = await world(t, { wait: 60 });
      await f.release("one");
      f.npm();
      const two = f.commit("two", { build: f.slow(works ? "true" : f.once) });
      const prepared = f.run("prepare", two);
      await f.building();
      const updated = f.run("update", two);
      await until(() => f.progress()?.step === "start");
      f.finish();
      assert.equal((await prepared).ok, works);
      const { ok, text } = await updated;
      assert.ok(ok, text);
      assert.equal(await f.page(), "two");
      assert.equal(
        f.npm().filter((call) => call === "ci").length,
        works ? 1 : 2,
      );
    });

  test("A preparation that is killed leaves nothing to install", async (t) => {
    const f = await world(t);
    const one = await f.release("one");
    const two = f.commit("two", { build: f.slow() });
    const prepared = f.run("prepare", two);
    await f.building();
    f.kill();
    assert.equal((await prepared).ok, false);
    const [draft, ...more] = f.ready();
    assert.deepEqual(more, []);
    assert.match(draft, /^\.new-/);
    assert.equal(isReady(join(f.app, "../home/.ducky"), two), false);
    // A newer version removes it, and then the older one that was ready.
    for (const version of ["three", "four"]) {
      const commit = f.commit(version);
      assert.ok((await f.run("prepare", commit)).ok);
      assert.deepEqual(f.ready(), [commit]);
    }
    assert.deepEqual(f.kept(), [one]);
  });

  test("A preparation that never ends stops itself, without the server", async (t) => {
    const f = await world(t, { limit: 4 });
    await f.release("one");
    const slow = f.commit("slow", { build: f.slow() });
    const prepared = f.run("prepare", slow);
    await f.building();
    assert.equal((await prepared).ok, false);
    await f.stopped();
    f.silence();
    assert.equal((await f.run("prepare", f.commit("two"))).ok, false);
    const lock = f.lockBuild();
    assert.ok(lock);
    lock.close();
    assert.equal(f.failures().at(-1).step, "download");
  });

  test("A rollback or a release of a kept version keeps the one that is prepared", async (t) => {
    const f = await world(t);
    await f.release("one");
    const two = await f.release("two");
    const three = f.commit("three", { build: f.slow() });
    const prepared = f.run("prepare", three);
    await f.building();
    const back = await f.run("rollback");
    assert.ok(back.ok, back.text);
    assert.equal(await f.page(), "one");
    f.finish();
    assert.ok((await prepared).ok);
    assert.ok((await f.run("update", two)).ok);
    assert.equal(await f.page(), "two");
    assert.deepEqual(f.ready(), [three]);
  });

  test("A preparation does nothing while a release or a build runs", async (t) => {
    const f = await world(t);
    await f.release("one");
    f.npm();
    const two = f.commit("two");
    for (const take of [f.lock, f.lockBuild]) {
      const lock = take();
      const { ok, text } = await f.run("prepare", two);
      assert.ok(ok, text);
      lock?.close();
    }
    const building = f.lockBuild();
    const refused = await f.run("update", two);
    assert.equal(refused.ok, false);
    assert.match(refused.text, /still being prepared/);
    assert.equal(f.progress()?.during, "start");
    building?.close();
    assert.deepEqual(f.npm(), []);
    // Nothing of the preparation is a failure.
    assert.deepEqual(
      f.failures().map((line) => line.command),
      ["update"],
    );
  });

  test("A release that does not answer gives way to the last one", async (t) => {
    const f = await world(t);
    const one = await f.release("one");
    const two = await f.release("two");
    f.commit("three", { snapshot: 502 });
    const failed = await f.run("local");
    assert.equal(failed.ok, false);
    assert.match(failed.text, new RegExp(two.slice(0, 7) + " is live again"));
    assert.equal(await f.page(), "two");
    assert.equal((await f.run("rollback")).ok, true);
    assert.equal(await f.page(), "one");
    assert.equal(f.linked("current"), one);
  });

  test("A slow version has the whole wait, and one whose process stopped does not", async (t) => {
    const f = await world(t);
    await f.release("one");
    // More than a quarter of the wait.
    const slow = await f.release("slow", { delay: 1300 });
    assert.equal(await f.page(), "slow");
    appendFileSync(f.serverLog, "from another start\n");
    const silent = f.commit("silent", { snapshot: 502 });
    assert.equal((await f.run("local")).ok, false);
    assert.equal(f.progress()?.wentBack, true);
    const broken = f.commit("broken", { broken: true, delay: 300 });
    assert.equal((await f.run("local")).ok, false);
    assert.equal(f.linked("current"), slow);
    const { step, during } = f.progress()!;
    assert.deepEqual([step, during], ["failed", "restart"]);

    // The log keeps both.
    assert.equal(statSync(f.log).mode & 0o777, 0o600);
    const [first, second, ...more] = f.failures();
    assert.deepEqual(more, []);
    assert.deepEqual(
      [first, second].map((line) => [line.command, line.commit, line.step]),
      [
        ["local", silent, "restart"],
        ["local", broken, "restart"],
      ],
    );
    // With what the service said since that start.
    assert.doesNotMatch(first.output.join(), /another start|broken/);
    assert.match(second.output.join("\n"), /^Error: broken$/m);
    assert.ok(second.output.length <= 20);
    for (const { at, message } of [first, second]) {
      assert.ok(Date.now() - Date.parse(at) < 60_000);
      assert.match(message, /is live again.*update\.log.*server\.log/);
    }
    assert.match(first.request, /^GET \/api\/snapshot answered 502/);
    assert.ok(first.waited >= 2, String(first.waited));
    assert.match(second.request, /^GET \/ failed .*ECONNREFUSED/);
    assert.ok(second.waited < 2, String(second.waited));

    // The previous version can fail too. The log tells both.
    const server = join(f.app, "../home/.ducky/current/server.mjs");
    writeFileSync(server, "throw Error('broken')");
    f.commit("last", { snapshot: 503 });
    assert.equal((await f.run("local")).ok, false);
    assert.equal(f.progress()?.wentBack, undefined);
    const last = f.failures()[2];
    assert.doesNotMatch(last.output.join(), /broken/);
    assert.match(last.request, /answered 503/);
    assert.match(last.message, /answered 503.*ECONNREFUSED/);
  });

  test("A rollback returns to the previous release, and back", async (t) => {
    const f = await world(t);
    await f.release("one");
    assert.equal((await f.run("rollback")).ok, false);
    assert.equal(await f.page(), "one");
    const two = await f.release("two");
    const three = await f.release("three");
    assert.deepEqual(f.kept(), [two, three].sort());
    assert.ok((await f.run("rollback")).ok);
    assert.equal(await f.page(), "two");
    assert.ok((await f.run("rollback")).ok);
    assert.equal(await f.page(), "three");
  });

  test("Releasing the live commit again keeps the previous one", async (t) => {
    const f = await world(t);
    const one = await f.release("one");
    await f.release("two");
    assert.ok((await f.run("local")).ok);
    assert.equal(f.linked("previous"), one);
    assert.equal(await f.page(), "two");
  });

  test("A service that starts elsewhere is left alone", async (t) => {
    const f = await world(t);
    f.commit("one");
    f.plist(f.app);
    const refused = await f.run("local");
    assert.equal(refused.ok, false);
    assert.match(refused.text, /remote:setup/);
    assert.equal(f.linked("current"), false);
  });

  test("Each kept release has the database as it left it", async (t) => {
    const f = await world(t);
    await f.release("one");
    const two = await f.release("two");
    const three = await f.release("three");
    assert.deepEqual(f.copies(), [`release-${two}.sqlite`]);
    assert.ok((await f.run("rollback")).ok);
    assert.deepEqual(
      f.copies(),
      [two, three].map((id) => `release-${id}.sqlite`).sort(),
    );
  });

  test("A release that upgrades the database and fails gives both back", async (t) => {
    const f = await world(t);
    const one = await f.release("one");
    f.sql("INSERT INTO note VALUES ('kept')");
    const two = f.commit("two", { format: 2, snapshot: 502 });
    const failed = await f.run("local");
    assert.equal(failed.ok, false);
    assert.match(failed.text, /is live again.*uses the database copy/);
    // No time is lost on a database that the older release cannot read.
    assert.deepEqual(f.starts(), [one, two, one]);
    assert.equal(await f.page(), "one");
    assert.deepEqual(
      { ...f.sql("PRAGMA user_version")[0] },
      { user_version: 1 },
    );
    assert.equal(f.sql("SELECT value FROM note")[0].value, "kept");
  });

  test("A live release that fails when it is installed again does not bring an old copy back", async (t) => {
    const f = await world(t);
    // It can read format 2, but left its copy in format 1.
    await f.release("one", { format: 2 });
    f.sql("PRAGMA user_version = 1");
    const two = await f.release("two", { format: 2 });
    f.sql("INSERT INTO note VALUES ('new')");
    const server = join(f.app, "../home/.ducky/current/server.mjs");
    writeFileSync(server, "throw Error('broken')");
    assert.equal(f.linked("current"), two);
    assert.equal((await f.run("local")).ok, false);
    assert.equal(await f.page(), "one");
    assert.equal(f.sql("SELECT value FROM note")[0].value, "new");
  });

  test("A copy can be restored while the release stays", async (t) => {
    const f = await world(t);
    const one = await f.release("one");
    f.sql("INSERT INTO note VALUES ('old')");
    await f.release("two");
    f.sql("UPDATE note SET value = 'new'");
    const unknown = await f.run("restore", "../projects.sqlite");
    assert.equal(unknown.ok, false);
    assert.match(unknown.text, new RegExp(`release-${one}.sqlite`));
    assert.equal(f.sql("SELECT value FROM note")[0].value, "new");
    const done = await f.run("restore", `release-${one}.sqlite`);
    assert.ok(done.ok, done.text);
    assert.equal(f.sql("SELECT value FROM note")[0].value, "old");
    assert.equal(await f.page(), "two");
  });

  test("A rollback past a database upgrade uses the older copy", async (t) => {
    const f = await world(t);
    await f.release("one");
    f.sql("INSERT INTO note VALUES ('old')");
    const two = await f.release("two", { format: 2 });
    f.sql("UPDATE note SET value = 'new'");
    const done = await f.run("rollback");
    assert.ok(done.ok, done.text);
    assert.match(done.text, /uses the database copy/);
    assert.equal(await f.page(), "one");
    assert.equal(f.sql("SELECT value FROM note")[0].value, "old");
    const id = crypto.randomUUID();
    const { plans, close } = openStores(f.dbPath);
    plans.add({
      ...{
        id,
        title: "Sample",
        awaited: "",
        createdAt: "2026-01-01T00:00:00Z",
      },
      ...{ condition: { type: "pr", number: 1 }, state: { kind: "waiting" } },
      request: {
        ...{ requestId: id, orchestrator: "paseo", projectId: id },
        ...{ profile: "auto", provider: "codex", instructions: "" },
        prompt: "Sample",
      },
    });
    close();
    // The app of this test reads only its own format.
    f.sql("PRAGMA user_version = 1");
    // The release cannot read this copy, so nothing may change.
    const refused = await f.run("restore", `release-${two}.sqlite`);
    assert.equal(refused.ok, false);
    assert.match(refused.text, /as it was/);
    const after = openStores(f.dbPath);
    assert.deepEqual(
      after.plans.list().map((p) => p.state.kind),
      ["waiting"],
    );
    assert.equal(after.plans.paused(), false);
    after.close();
    assert.equal(await f.page(), "one");
    assert.equal(f.sql("SELECT value FROM note")[0].value, "old");
  });

  test("The latest commit that passed its CI goes live, not the local one", async (t) => {
    const f = await world(t);
    await f.release("one");
    // CI ran its checks.
    const two = f.commit("two", { check: "false" });
    const three = f.commit("three");
    f.commit("local");
    f.npm();
    f.write("draft");
    f.publish([three, "PENDING"], [two, "SUCCESS"]);
    const done = await f.run();
    assert.ok(done.ok, done.text);
    assert.match(done.text, /its CI is running/);
    assert.deepEqual(f.npm(), ["ci", "run build", "prune"]);
    assert.equal(await f.page(), "two");
    assert.equal(f.linked("current"), two);
    assert.equal(f.date(two), "2026-01-02T10:00:00Z");
    assert.equal(f.progress()?.step, "done");
    assert.match(f.git("status", "--porcelain"), /page.html/);
    assert.equal(f.git("show", "HEAD:page.html"), "local");
  });

  test("Without a passed CI or an answer from GitHub, nothing changes", async (t) => {
    const f = await world(t);
    const one = await f.release("one");
    const two = f.commit("two");
    f.publish([two, "FAILURE"], [one, null]);
    const refused = await f.run();
    assert.equal(refused.ok, false);
    assert.match(refused.text, /No recent commit of main passed/);
    writeFileSync(join(f.app, "../main.json"), "{}");
    const silent = await f.run();
    assert.equal(silent.ok, false);
    assert.match(silent.text, /GitHub does not answer/);
    assert.equal(await f.page(), "one");
    assert.deepEqual(f.kept(), [one]);
  });

  test("A change of the macOS services waits for the setup", async (t) => {
    const f = await world(t);
    const one = await f.release("one", { services: "old" });
    const services = readFileSync(setup, "utf8");
    const two = f.commit("two", { services });
    f.publish([two, "SUCCESS"], [one, "SUCCESS"]);
    for (let i = 0; i < 2; i++) {
      const refused = await f.run();
      assert.equal(refused.ok, false);
      assert.match(refused.text, /remote:setup[^]*npm run release/);
      assert.equal(await f.page(), "one");
      assert.deepEqual(f.kept(), [one]);
    }
    const prepared = await f.setup();
    assert.ok(prepared.ok, prepared.text);
    const done = await f.run();
    assert.ok(done.ok, done.text);
    assert.doesNotMatch(done.text, /macOS services/);
    assert.equal(await f.page(), "two");
    const back = await f.run("rollback");
    assert.ok(back.ok, back.text);
    assert.match(back.text, /another version of the macOS services/);
    assert.equal(await f.page(), "one");
  });

  test("A change of the gateway is announced and installed", async (t) => {
    const f = await world(t);
    const one = await f.release("one");
    const two = f.commit("two", { gateway: "new" });
    f.publish([two, "SUCCESS"], [one, "SUCCESS"]);
    const done = await f.run();
    assert.ok(done.ok, done.text);
    assert.match(
      done.text,
      /git pull && npm ci\nnpm run remote:setup -- gateway/,
    );
    assert.equal(await f.page(), "two");
    assert.doesNotMatch((await f.run()).text, /gateway/);
  });

  const updates = { repository: other };

  test("The first version from another repository asks for its name, and a rollback returns", async (t) => {
    const f = await world(t);
    const one = await f.release("one");
    f.publish([one, "SUCCESS"]);
    assert.ok((await f.run()).ok);
    const { repository: own } = f.facts(one);
    assert.match(own, /^[\w-]+\/[\w-]+$/);
    f.sql("INSERT INTO note VALUES ('kept')");
    const two = f.alone("two");
    f.publishOther([two, "SUCCESS"]);
    f.settings({ updates });

    const refused = await f.run();
    assert.equal(refused.ok, false);
    assert.match(
      refused.text,
      /This is the first version from sample\/ducky\..*npm run release -- latest sample\/ducky/,
    );
    assert.equal(await f.page(), "one");
    assert.deepEqual(f.kept(), [one]);

    const done = await f.run("latest", other);
    assert.ok(done.ok, done.text);
    assert.equal(await f.page(), "two");
    assert.equal(f.sql("SELECT value FROM note")[0].value, "kept");
    assert.deepEqual(f.facts(two), {
      ...{ date: "2026-01-02T10:00:00Z", repository: other },
    });
    assert.equal(f.downloads().at(-1), "repos/" + other);
    // The next ones are ordinary.
    const three = f.commit("three");
    f.publishOther([three, "SUCCESS"], [two, "SUCCESS"]);
    assert.ok((await f.run()).ok);
    assert.equal(await f.page(), "three");
    assert.ok((await f.run("rollback", two)).ok);

    const back = await f.run("latest", own);
    assert.ok(back.ok, back.text);
    assert.equal(await f.page(), "one");
    assert.ok((await f.run("rollback")).ok);
    assert.equal(await f.page(), "two");
    assert.equal(f.sql("SELECT value FROM note")[0].value, "kept");
  });

  test("A return to the version before works after the first one from another repository", async (t) => {
    const f = await world(t);
    const one = await f.release("one");
    f.sql("INSERT INTO note VALUES ('kept')");
    const two = f.alone("two");
    assert.ok((await f.run("update", two, "2026-01-01T00:00:00Z", other)).ok);
    assert.equal(await f.page(), "two");
    const back = await f.run("rollback");
    assert.ok(back.ok, back.text);
    assert.equal(await f.page(), "one");
    assert.equal(f.linked("current"), one);
    assert.equal(f.sql("SELECT value FROM note")[0].value, "kept");
  });

  test("A version that was prepared from the other repository gets the new name", async (t) => {
    const f = await world(t);
    await f.release("one");
    const two = f.commit("two");
    const date = "2026-01-02T10:00:00Z";
    assert.ok((await f.run("prepare", two, date, "example/ducky")).ok);
    assert.equal(f.facts(two).repository, "example/ducky");
    f.npm();
    assert.ok((await f.run("update", two, date, other)).ok);
    assert.deepEqual(f.npm(), []);
    assert.deepEqual(f.facts(two), { date, repository: other });
  });

  test("Another repository that does not answer, or settings that are wrong, change nothing", async (t) => {
    const f = await world(t);
    const one = await f.release("one");
    f.settings({ updates });
    const silent = await f.run();
    assert.equal(silent.ok, false);
    assert.match(silent.text, /GitHub does not answer/);
    f.publishOther([f.commit("two"), "FAILURE"]);
    assert.match((await f.run()).text, /No recent commit of main passed/);
    f.settings([]);
    assert.match((await f.run()).text, /cannot read settings\.json/);
    assert.match((await f.run("latest", "ducky")).text, /^Usage/);
    assert.equal(await f.page(), "one");
    assert.deepEqual(f.kept(), [one]);
    // They are not needed for these.
    await f.release("three");
    assert.ok((await f.run("rollback")).ok);
  });

  test("The commands for the macOS services get the files of another repository", async (t) => {
    const f = await world(t);
    await f.release("one", { services: "old" });
    f.publishOther([f.alone("two", { services: "new" }), "SUCCESS"]);
    f.settings({ updates });
    const refused = await f.run();
    assert.equal(refused.ok, false);
    assert.match(
      refused.text,
      /git fetch https:\S+sample\/ducky\.git main && git switch --detach FETCH_HEAD && npm ci\n.*remote:setup.*\nnpm run release -- latest sample\/ducky/,
    );
  });

  test("A finished job does not run again when the Mac restarts", async (t) => {
    const f = await world(t);
    await f.release("one");
    const job = join(
      f.app,
      "../home/Library/LaunchAgents/local.ducky.update.plist",
    );
    const two = f.commit("two");
    writeFileSync(job, "");
    assert.ok((await f.run("update", two)).ok);
    assert.equal(existsSync(job), false);
    writeFileSync(job, "");
    assert.equal((await f.run("update", "f".repeat(40))).ok, false);
    assert.equal(existsSync(job), false);
  });

  test("Two releases never run together", async (t) => {
    const f = await world(t);
    await f.release("one");
    const lock = f.lock();
    f.commit("two");
    const refused = await f.run("local");
    assert.equal(refused.ok, false);
    assert.match(refused.text, /Another release is running/);
    assert.equal(f.progress()?.step, "done");
    lock?.close();
    assert.ok((await f.run("local")).ok);
    assert.equal(await f.page(), "two");
  });

  test("The restart gives up when a launch does not finish", async (t) => {
    const f = await world(t);
    const one = await f.release("one", { sending: 1 });
    const two = f.commit("two");
    const waiting = f.run("local");
    await until(() => f.progress()?.step === "restart");
    // Nothing else can build now, and so remove the version before it is live.
    assert.equal(f.lockBuild(), undefined);
    const refused = await waiting;
    assert.equal(refused.ok, false);
    assert.match(refused.text, /did not finish/);
    assert.deepEqual(f.ready(), [two]);
    assert.equal(await f.page(), "one");
    assert.equal(f.linked("current"), one);
    assert.equal(f.progress()?.step, "failed");
  });

  test("An interrupted update or rollback can run again", async (t) => {
    const f = await world(t);
    const one = await f.release("one");
    const two = f.commit("two");
    assert.ok((await f.run("update", two, "2026-01-02T10:00:00Z")).ok);
    assert.ok((await f.run("update", two)).ok);
    assert.equal(await f.page(), "two");
    assert.equal(f.linked("previous"), one);
    assert.ok((await f.run("rollback", one)).ok);
    assert.ok((await f.run("rollback", one)).ok);
    assert.equal(await f.page(), "one");
    assert.equal(f.linked("previous"), two);
  });

  test("A rollback that fails for another reason keeps the database", async (t) => {
    const f = await world(t);
    await f.release("one");
    f.sql("INSERT INTO note VALUES ('old')");
    await f.release("two");
    f.sql("UPDATE note SET value = 'new'");
    const server = join(f.app, "../home/.ducky/previous/server.mjs");
    writeFileSync(server, "throw Error('broken')");
    const failed = await f.run("rollback");
    assert.equal(failed.ok, false);
    assert.equal(f.progress()?.step, "failed");
    assert.equal(f.progress()?.wentBack, undefined);
    assert.equal(await f.page(), "two");
    assert.equal(f.sql("SELECT value FROM note")[0].value, "new");
  });

  test("An interrupted rollback still finds the older copy of the database", async (t) => {
    const f = await world(t);
    const one = await f.release("one");
    f.sql("INSERT INTO note VALUES ('old')");
    const two = await f.release("two", { format: 2 });
    f.sql("UPDATE note SET value = 'new'");
    // The Mac stopped after the older release became "current".
    f.link("previous", two);
    f.link("current", one);
    const done = await f.run("rollback", one);
    assert.ok(done.ok, done.text);
    assert.match(f.progress()!.message!, /uses the database copy/);
    assert.equal(await f.page(), "one");
    assert.equal(f.sql("SELECT value FROM note")[0].value, "old");
  });

  test("A failed update that the Mac interrupted keeps the readable copy", async (t) => {
    const f = await world(t);
    const one = await f.release("one");
    f.sql("INSERT INTO note VALUES ('kept')");
    // Only a kept release can be tried again without a new build.
    const two = await f.release("two", { format: 2 });
    const page = join(f.app, "../home/.ducky/current/server.mjs");
    writeFileSync(page, "throw Error('broken')");
    f.link("previous", two);
    // The older release was coming back, but the database has the new format.
    f.link("current", one);
    f.report(two, "restart");
    assert.equal((await f.run("update", two)).ok, false);
    assert.equal(await f.page(), "one");
    assert.equal(f.sql("SELECT value FROM note")[0].value, "kept");
  });

  test("Ctrl-C during the restart does not leave a broken version", async (t) => {
    const f = await world(t);
    const one = await f.release("one");
    // Some services have no log.
    f.plist(join(f.app, "../home/.ducky/current"), "");
    const two = f.commit("two", { snapshot: 502 });
    const done = f.run("local");
    await until(() => f.linked("current") === two);
    f.interrupt();
    assert.match((await done).text, /does not answer.*is live again/);
    assert.equal(f.linked("current"), one);
    assert.equal(await f.page(), "one");
  });

  test("An update never starts on an old copy of the database", async (t) => {
    const f = await world(t);
    await f.release("one");
    const two = await f.release("two", { format: 2 });
    assert.ok((await f.run("rollback")).ok);
    f.sql("INSERT INTO note VALUES ('later')");
    const server = join(f.app, "../home/.ducky/previous/server.mjs");
    // It fails on the current database only, so the old copy would hide the loss.
    writeFileSync(
      server,
      readFileSync(server, "utf8").replace(
        "createServer((",
        'if (db.prepare("SELECT * FROM note").all().length) throw Error("broken");createServer((',
      ),
    );
    assert.equal((await f.run("update", two)).ok, false);
    assert.equal(await f.page(), "one");
    assert.equal(f.sql("SELECT value FROM note")[0].value, "later");
  });

  test("Listing the copies is not reported as a failed release", async (t) => {
    const f = await world(t);
    await f.release("one");
    assert.match((await f.run("restore")).text, /Copies:/);
    assert.equal(f.progress()?.step, "done");
  });
});

test("A file or a folder has the ID that Git gives it", () => {
  const cwd = folder("git");
  const git = (...args: string[]) =>
    execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
  git("init", "-q");
  for (const path of ["a/b", "a.d"])
    mkdirSync(join(cwd, "deploy", path), { recursive: true });
  for (const path of ["a/b/c", "a.d/e", "a-b", "z"])
    writeFileSync(join(cwd, "deploy", path), path);
  execFileSync("chmod", ["+x", join(cwd, "deploy/z")]);
  git("add", "-A");
  const tree = git("write-tree");
  assert.equal(gitId(join(cwd, "deploy")), git("rev-parse", tree + ":deploy"));
  assert.equal(
    gitId(join(cwd, "deploy/a-b")),
    git("rev-parse", tree + ":deploy/a-b"),
  );
});
