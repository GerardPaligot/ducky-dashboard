import "../testing/setup.ts";
import { folder } from "../testing/folder.ts";
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:net";
import { once } from "node:events";
import { basename, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { type TestContext } from "node:test";
import { fileURLToPath } from "node:url";

import {
  lockBuild,
  lockReleases,
  readProgress,
  releaseDate,
  writeProgress,
} from "../server/storage/release.ts";
import { mainAnswer } from "../server/fixture.ts";

const script = fileURLToPath(new URL("release.mjs", import.meta.url));
// The repository that the owner chooses instead of the one of package.json.
export const other = "sample/ducky";
const remote = fileURLToPath(new URL("remote.mjs", import.meta.url));
export const setup = fileURLToPath(
  new URL("mac-services.mjs", import.meta.url),
);

// A small app, a home folder and a launchctl that starts the app from them.
// Its npm does what a release needs without starting Node, unless `realNpm` is set.
// `wait` is the longest wait for a launch or a preparation, in seconds.
// `limit` is the one of a preparation.
export async function world(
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
  const service = join(agents, "local.ducky.server.plist");
  const plist = (folder: string, log = serverLog, more = "") =>
    writeFileSync(
      service,
      `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>WorkingDirectory</key><string>${folder}</string>
${log && `<key>StandardErrorPath</key><string>${log}</string>`}
<key>EnvironmentVariables</key><dict><key>DUCKY_PORT</key><string>${port}</string>${more}</dict>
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
# It knows one service, and the cleanup of a test names none.
case "$1 $2" in
  *" "gui/*/local.ducky.server | bootout\\ | bootstrap*) ;;
  *) exit 113 ;;
esac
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
export const db = new DatabaseSync(process.env.HOME + "/.ducky/projects.sqlite");
export const { user_version } = db.prepare("PRAGMA user_version").get();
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
    setup: () => start(remote, ["https://ducky.example.com", "user@server"]),
    release,
    publish,
    plist,
    service,
    // What launchd was told, without its answers.
    isRunning: () => existsSync(pid),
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

export const until = async (done: () => boolean) => {
  const end = Date.now() + 60_000;
  while (!done()) {
    if (Date.now() > end) throw Error("Never true: " + done);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
};

export const skip =
  process.platform !== "darwin" && "plutil exists only on macOS";
