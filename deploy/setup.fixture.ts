import "../testing/setup.ts";
import { folder, shortFolder, temporaryName } from "../testing/folder.ts";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:net";
import { basename, dirname, join } from "node:path";
import { type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { doorsOf } from "../command/doors.ts";
import { mainAnswer } from "../server/fixture.ts";
import { gitId } from "../server/storage/release.ts";

export const worktree = fileURLToPath(new URL("..", import.meta.url));

export async function freePort() {
  const probe = createServer().listen(0, "127.0.0.1");
  await once(probe, "listening");
  const { port } = probe.address() as { port: number };
  probe.close();
  await once(probe, "close");
  return port;
}

// A launchctl that works like the real one, by label. It reads the file of a service once,
// starts its program again whenever it stops, and forgets it only with `bootout`.
const launchctl = (state: string) => `#!${process.execPath}
import { execFileSync, spawn } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
const state = ${JSON.stringify(state)};
mkdirSync(state, { recursive: true });
const [command, target, file] = process.argv.slice(2);
const runs = (pid) => { try { return process.kill(pid, 0); } catch { return false; } };
const at = (label) => join(state, label);
if (command === "keep") {
  const { args, cwd, env, keeps } = JSON.parse(readFileSync(at(target), "utf8"));
  let child, ends = false;
  // All that the program started ends with it.
  const stop = (signal) => { try { process.kill(-child.pid, signal); } catch {} };
  process.on("SIGTERM", () => { ends = true; stop("SIGTERM"); setTimeout(stop, 2000, "SIGKILL"); });
  while (!ends) {
    child = spawn(args[0], args.slice(1), { cwd, env, stdio: "inherit", detached: true });
    child.on("error", () => {});
    writeFileSync(at(target) + ".pid", String(child.pid ?? ""));
    await new Promise((resolve) => child.once("close", resolve).once("error", resolve));
    stop("SIGKILL");
    // Like the job of an update, which runs once.
    if (!keeps) break;
    if (!ends) await sleep(100);
  }
  process.exit(0);
}
const label = file ? basename(file, ".plist") : target.split("/").at(-1);
if (command === "print") {
  if (!existsSync(at(label))) process.exit(113);
  const pid = existsSync(at(label) + ".pid") ? readFileSync(at(label) + ".pid", "utf8") : "";
  const { env } = JSON.parse(readFileSync(at(label), "utf8"));
  const variables = Object.entries(env).map(([name, value]) => "\\t\\t" + name + " => " + value + "\\n");
  console.log("\\tenvironment = {\\n" + variables.join("") + "\\t}");
  if (pid && runs(Number(pid))) console.log("\\tpid = " + pid);
  process.exit(0);
}
appendFileSync(at("calls"), command + " " + label + "\\n");
if (command === "bootout") {
  if (!existsSync(at(label))) process.exit(3);
  const keeper = Number(readFileSync(at(label) + ".keeper", "utf8"));
  if (keeper && runs(keeper)) process.kill(keeper, "SIGTERM");
  while (keeper && runs(keeper)) await sleep(20);
  for (const name of [label, label + ".pid", label + ".keeper"]) rmSync(at(name), { force: true });
} else if (command === "bootstrap") {
  if (existsSync(at(label))) process.exit(5);
  const service = JSON.parse(execFileSync("/usr/bin/plutil", ["-convert", "json", "-o", "-", file], { encoding: "utf8" }));
  // Only the variables of the file, as for the real service.
  // Nothing connects: the tunnel only waits.
  const args = service.ProgramArguments.map((text) => text.replace('exec /usr/bin/ssh "$@"', "exec cat >/dev/null"));
  const told = { args, cwd: service.WorkingDirectory, env: { ...service.EnvironmentVariables, HOME: process.env.HOME, ${temporaryName}: process.env.${temporaryName} }, keeps: service.KeepAlive ?? false };
  writeFileSync(at(label), JSON.stringify(told));
  const log = openSync(service.StandardErrorPath, "a");
  const child = spawn(process.execPath, [process.argv[1], "keep", label], { detached: true, stdio: ["ignore", log, log] });
  writeFileSync(at(label) + ".keeper", String(child.pid));
  child.unref();
} else process.exit(64);
`;

export type Name = "dashboard" | "server" | "tunnel";
type Script = (name: string, text: string) => void;

// What differs from one system to another.
export type System = {
  // The command of the services, and the text of a false one, which keeps what it knows in
  // `state`.
  command: string;
  text?(state: string): string;
  // The other tools that only this system has.
  tools(add: { bin: string; script: Script }): void;
  path(bin: string): string;
  env?: (root: string) => NodeJS.ProcessEnv;
  file(home: string, name: Name): string;
  read(file: string): any;
  // The words that stop a service and forget it.
  end(label: string): string[];
  // Throws when a start could reach the services of the computer.
  check?: (path: string, bin: string) => void;
};

const mac: System = {
  command: "launchctl",
  text: launchctl,
  tools({ script }) {
    script("sw_vers", "echo 14.0");
  },
  path: (bin) => `${bin}:/usr/bin:/bin:/usr/sbin:/sbin`,
  file: (home, name) =>
    join(home, `Library/LaunchAgents/local.ducky.${name}.plist`),
  read: (file) =>
    JSON.parse(
      execFileSync("/usr/bin/plutil", ["-convert", "json", "-o", "-", file], {
        encoding: "utf8",
      }),
    ),
  end: (label) => ["bootout", "gui/0/" + label],
};

export const pretendMac = (t: TestContext) => pretend(t, mac);

// An empty home folder, and a folder with only pretend tools.
export async function pretend(
  t: TestContext,
  system: System,
  home = "",
  root = folder("setup"),
) {
  home ||= join(root, "home");
  const [bin, state] = ["bin", "state"].map((n) => join(root, n));
  for (const path of [home, bin]) mkdirSync(path, { recursive: true });
  const tool = (name: string, text: string) =>
    writeFileSync(join(bin, name), text, { mode: 0o755 });
  const script = (name: string, text: string) =>
    tool(name, "#!/bin/sh\n" + text + "\n");
  // A file without an ending is a module only when its folder says so.
  writeFileSync(join(bin, "package.json"), '{"type":"module"}');
  if (system.text) tool(system.command, system.text(state));
  symlinkSync(process.execPath, join(bin, "node"));
  system.tools({ bin, script });
  script("git", 'echo "git version 2.50.0"');
  script("claude", "exit 0");
  script("paseo", "exit 0");
  const short = shortFolder();
  const env: NodeJS.ProcessEnv = {
    HOME: home,
    PATH: system.path(bin),
    DUCKY_PORT: String(await freePort()),
    DUCKY_RELEASE_SECONDS: "20",
    DUCKY_RELEASE_WAIT_SECONDS: "1",
    // `tsx` opens a socket there.
    [temporaryName]: short.path,
    ...system.env?.(root),
  };
  const children: { stop(): void; ended: Promise<unknown> }[] = [];
  const databases = new Set<string | undefined>([undefined]);
  const control = (...args: string[]) =>
    spawnSync(join(bin, system.command), args, { env, encoding: "utf8" });
  const loaded = () =>
    existsSync(state)
      ? readdirSync(state).filter((name) => /^local\.ducky\.\w+$/.test(name))
      : [];
  t.after(async () => {
    for (const { stop } of children) stop();
    await Promise.all(children.map(({ ended }) => ended));
    for (const label of loaded()) control(...system.end(label));
    // The path of this home is too long for a socket, so they are not in `root`.
    for (const database of databases)
      rmSync(dirname(doorsOf(database, home).command), {
        ...{ recursive: true, force: true },
      });
    rmSync(root, { recursive: true, force: true, maxRetries: 5 });
    short.close();
  });
  const live = join(home, ".ducky");
  const plist = (name: Name) => system.file(home, name);
  const page = async (port = env.DUCKY_PORT) =>
    (await fetch(`http://127.0.0.1:${port}/`)).text();
  return {
    ...{ root, home, bin, env, live, tool, script, plist, control, loaded },
    // Starts a script of the folder that somebody downloaded.
    start(file: string, args: string[], more: NodeJS.ProcessEnv = {}) {
      const given = { ...env, ...more };
      databases.add(given.DUCKY_DB);
      // What a test loads comes after what the system loads.
      if (env.NODE_OPTIONS && more.NODE_OPTIONS)
        given.NODE_OPTIONS = `${env.NODE_OPTIONS} ${more.NODE_OPTIONS}`;
      system.check?.(given.PATH!, bin);
      const child = spawn(process.execPath, [file, ...args], {
        env: given,
        detached: true,
      });
      const stop = () => {
        try {
          process.kill(-child.pid!, "SIGKILL");
        } catch {
          // It ended.
        }
      };
      let text = "";
      for (const stream of [child.stdout, child.stderr])
        stream.on("data", (part) => (text += part));
      const ended = once(child, "close");
      children.push({ stop, ended });
      const done = ended.then(([code]) => ({ ok: code === 0, text }));
      return { done, stop };
    },
    calls: () =>
      existsSync(join(state, "calls"))
        ? readFileSync(join(state, "calls"), "utf8").trim().split("\n")
        : [],
    service: (name: Name = "server") => system.read(plist(name)),
    current: () =>
      existsSync(join(live, "current"))
        ? basename(readlinkSync(join(live, "current")))
        : undefined,
    // What the system read of the file at its last start.
    told: (name: Name) =>
      JSON.parse(readFileSync(join(state, "local.ducky." + name), "utf8")),
    page,
    // Once another process has the port.
    async shows(version: string) {
      let shown = "";
      for (const end = Date.now() + 15_000; Date.now() < end;) {
        shown = await page().catch(() => "");
        if (shown === version) return;
        await new Promise((done) => setTimeout(done, 50));
      }
      throw Error(`The page never showed ${version}, but: ${shown}`);
    },
  };
}

type How = {
  // Code that runs at the start of the service, and of its dashboard.
  broken?: string;
  brokenPage?: string;
  sending?: number;
  // A version from before the dashboard, which serves its page itself.
  old?: boolean;
  // A version with a dashboard, from before the socket of the paired devices.
  port?: boolean;
};

// A small Ducky, as a version of GitHub.
const app = (version: string, { broken = "", old, port, sending = 0 }: How) => `
import { createServer } from "node:http";
import { appendFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { commandFolder, link } from ${JSON.stringify(join(worktree, "server/command-link.ts"))};
import { doorsOf, openDoors } from ${JSON.stringify(join(worktree, "command/doors.ts"))};
const { env } = process;
appendFileSync(env.HOME + "/starts", ${JSON.stringify(version)} + "\\n");
const file = env.DUCKY_DB || env.HOME + "/.ducky/projects.sqlite";
const command = commandFolder(file);
mkdirSync(command, { recursive: true });
writeFileSync(command + "/ducky", "#!/bin/sh\\necho " + ${JSON.stringify(version)} + "\\n", { mode: 0o700 });
link(env.HOME, command + "/ducky");
${broken}
const db = new DatabaseSync(file);
db.exec("CREATE TABLE IF NOT EXISTS note (value TEXT)");
const open = () => createServer((req, res) => {
  if (req.url === "/api/update") return res.end('{"sending":${sending}}');
  res.end(readFileSync("dist/index.html"));
});
if (${!!old}) open().listen(env.DUCKY_PORT || 4179, "127.0.0.1");
else {
  await openDoors(doorsOf(env.DUCKY_DB), { command: open(), dashboard: open() });
  const { openDashboard, runDashboard } = await import(${JSON.stringify(join(worktree, "server/dashboard-service.ts"))});
  const note = (line) => console.error(line);
  openDashboard({
    isInstalled: true,
    note,
    run: () => runDashboard({ entry: "dist/command/dashboard.mjs", note, socket: doorsOf(env.DUCKY_DB).dashboard }),
  });
  if (${!port}) {
    const { openTunnel } = await import(${JSON.stringify(join(worktree, "server/tunnel-service.ts"))});
    openTunnel({ isInstalled: true, note });
  }
}
`;

// Its dashboard, which passes everything but the page.
const page = (version: string, { brokenPage = "", port }: How) => `
import { createServer, request } from "node:http";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
const { env } = process;
${brokenPage}
const html = fileURLToPath(new URL("../index.html", import.meta.url));
createServer((req, res) => {
  if (req.url === "/") return res.end(readFileSync(html));
  request({ socketPath: env.DUCKY_DASHBOARD_SOCKET, path: req.url }, (answer) => {
    res.statusCode = answer.statusCode;
    answer.pipe(res);
  }).on("error", () => ((res.statusCode = 503), res.end())).end();
}).listen(env.DUCKY_PORT || 4179, "127.0.0.1");
if (${!port} && env.DUCKY_PUBLIC_ORIGIN) {
  const { openDevices } = await import(${JSON.stringify(join(worktree, "command/dashboard/devices.ts"))});
  await openDevices(createServer((_, res) => res.end(${JSON.stringify(version)})), env.DUCKY_DASHBOARD_SOCKET);
}
if (process.send) process.on("disconnect", () => process.exit(0));
`;

const sources = ["deploy", "server", "services", "shared"];

// The folder that somebody downloaded, on a computer without Ducky.
export async function newcomer(
  t: TestContext,
  on: (t: TestContext) => ReturnType<typeof pretend> = pretendMac,
) {
  const mac = await on(t);
  const ducky = join(mac.root, "ducky");
  mkdirSync(ducky);
  for (const name of ["before", "command", ...sources])
    cpSync(join(worktree, name), join(ducky, name), {
      recursive: true,
      filter: (path) => !/\.(test|fixture)\.ts$/.test(path),
    });
  for (const name of ["package.json", ".nvmrc"])
    cpSync(join(worktree, name), join(ducky, name));
  symlinkSync(join(worktree, "node_modules"), join(ducky, "node_modules"));
  const commits = join(mac.root, "commits");
  const answer = join(mac.root, "main.json");
  mac.script(
    "gh",
    `echo "$*" >>'${mac.root}/gh-calls'
case "$2" in
  graphql) cat '${answer}' ;;
  */tarball/*) tar -czf - -C '${commits}' "\${2##*/}" ;;
esac`,
  );
  mac.script(
    "npm",
    `echo "$*" >>'${mac.root}/npm-calls'
case "$PWD $1" in '${ducky} ci') ln -s '${worktree}/node_modules' node_modules ;; esac`,
  );
  let count = 0;
  const oids: string[] = [];
  return {
    ...mac,
    ducky,
    npm: () =>
      existsSync(join(mac.root, "npm-calls"))
        ? readFileSync(join(mac.root, "npm-calls"), "utf8").trim().split("\n")
        : [],
    // A new commit of main that passed its CI.
    publish(version: string, how: How = {}) {
      const oid = String(++count).repeat(40).slice(0, 40);
      const at = join(commits, oid);
      const write = (path: string, text: string) => {
        mkdirSync(join(at, path, ".."), { recursive: true });
        writeFileSync(join(at, path), text);
      };
      cpSync(join(worktree, "deploy"), join(at, "deploy"), { recursive: true });
      if (!how.old) write("dist/command/dashboard.mjs", page(version, how));
      if (!how.old && !how.port) write("command/dashboard/devices.ts", "");
      write("package.json", '{"type":"module"}');
      write("dist/index.html", version);
      write("node_modules/tsx/dist/cli.mjs", app(version, how));
      // On Linux, tsx is only a module, and the service starts the app itself.
      write("node_modules/tsx/package.json", '{"exports":"./index.mjs"}');
      write("node_modules/tsx/index.mjs", "");
      write("server/says.ts", "");
      write("server/index.ts", app(version, how));
      oids.unshift(oid);
      writeFileSync(
        answer,
        JSON.stringify(
          mainAnswer(
            oids.map((oid) => ({
              ...{ oid, state: "SUCCESS" },
              services: gitId(join(commits, oid, "deploy/mac-services.mjs")),
              gateway: gitId(join(commits, oid, "deploy/gateway")),
            })),
          ),
        ),
      );
      return oid;
    },
    setup: (args: string[] = [], more: NodeJS.ProcessEnv = {}) =>
      mac.start(join(ducky, "deploy/setup.mjs"), args, more).done,
    starting: (more: NodeJS.ProcessEnv = {}) =>
      mac.start(join(ducky, "deploy/setup.mjs"), [], more),
    // What the command of the terminal prints, or nothing without one.
    terminal() {
      const command = join(mac.home, ".local/bin/ducky");
      if (!lstatSync(command, { throwIfNoEntry: false })) return;
      return execFileSync(command, { encoding: "utf8" }).trim();
    },
    // What started, the first one first. A broken version starts several times.
    starts: () =>
      existsSync(join(mac.home, "starts"))
        ? readFileSync(join(mac.home, "starts"), "utf8").trim().split("\n")
        : [],
    // A tunnel of the owner, which only waits.
    tunnel() {
      mkdirSync(join(mac.home, "Library/LaunchAgents"), { recursive: true });
      mkdirSync(mac.live, { recursive: true });
      writeFileSync(
        mac.plist("tunnel"),
        `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict><key>Label</key><string>local.ducky.tunnel</string>
<key>ProgramArguments</key><array><string>/bin/sleep</string><string>600</string></array>
<key>EnvironmentVariables</key><dict/><key>KeepAlive</key><true/>
<key>WorkingDirectory</key><string>${mac.home}</string>
<key>StandardErrorPath</key><string>${mac.live}/tunnel.log</string></dict></plist>`,
      );
    },
  };
}
