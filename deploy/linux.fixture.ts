import "../testing/setup.ts";
import { execFileSync } from "node:child_process";
import {
  accessSync,
  constants,
  existsSync,
  mkdirSync,
  readdirSync,
  realpathSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { delimiter, join } from "node:path";
import { type TestContext } from "node:test";
import { temporaryName } from "../testing/folder.ts";
import { places } from "../services/orca/places.mjs";
import { pretend, type System } from "./setup.fixture.ts";
import { systemd } from "./systemd.mjs";

// A systemctl that works like the real one, by unit. It reads the files only at
// `daemon-reload`, keeps a program alive, and stops only its first process or all of them,
// as the unit says.
export const systemctl = (state: string) => `#!${process.execPath}
import { spawn } from "node:child_process";
import { appendFileSync, existsSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
const state = ${JSON.stringify(state)};
mkdirSync(state, { recursive: true });
const units = join(process.env.HOME, ".config/systemd/user");
const wants = join(units, "default.target.wants");
const at = (label) => join(state, label);
const runs = (pid) => { try { return pid > 0 && process.kill(pid, 0); } catch { return false; } };
const number = (path) => existsSync(path) ? Number(readFileSync(path, "utf8")) : 0;
const fail = (code, text) => { console.error(text); process.exit(code); };

if (process.argv[2] === "keep") {
  const label = process.argv[3];
  const { args, cwd, env, keeps, group } = JSON.parse(readFileSync(at(label), "utf8"));
  let child, ends = false;
  const stop = (signal, all) => { try { process.kill(all ? -child.pid : child.pid, signal); } catch {} };
  process.on("SIGTERM", () => { ends = true; stop("SIGTERM", group); setTimeout(stop, 2000, "SIGKILL", group); });
  while (!ends) {
    child = spawn(args[0], args.slice(1), { cwd, env, stdio: "inherit", detached: true });
    child.on("error", () => {});
    writeFileSync(at(label) + ".pid", String(child.pid ?? 0));
    await new Promise((resolve) => child.once("exit", resolve).once("error", resolve));
    if (group) stop("SIGKILL", true);
    if (!keeps) break;
    if (!ends) await sleep(100);
  }
  if (!ends) for (const name of [label, label + ".pid", label + ".keeper"]) rmSync(at(name), { force: true });
  process.exit(0);
}

const [scope, command, unit, ...more] = process.argv.slice(2);
if (scope !== "--user") fail(64, "Only the services of the account.");
if (!process.env.XDG_RUNTIME_DIR) fail(1, "Failed to connect to bus");
if (command === "show-environment") process.exit(0);
const label = unit?.replace(/\\.service$/, "");
const isActive = () => existsSync(at(label)) && runs(number(at(label) + ".keeper"));
if (command === "show") {
  if (more.join() !== "--property=ActiveState,MainPID") fail(64, "Not known here: " + more);
  const pid = isActive() ? number(at(label) + ".pid") : 0;
  console.log("MainPID=" + (runs(pid) ? pid : 0));
  console.log("ActiveState=" + (!isActive() ? "inactive" : runs(pid) ? "active" : "activating"));
  process.exit(0);
}
appendFileSync(at("calls"), [command, label].filter(Boolean).join(" ") + "\\n");
const known = (label) => at("unit-" + label);
const link = join(wants, String(unit));
if (command === "daemon-reload") {
  for (const name of readdirSync(state)) if (name.startsWith("unit-")) rmSync(at(name));
  for (const name of existsSync(units) ? readdirSync(units) : []) {
    if (!name.endsWith(".service")) continue;
    const lines = readFileSync(join(units, name), "utf8").split("\\n");
    const all = (key) => lines.filter((line) => line.startsWith(key + "=")).map((line) => line.slice(key.length + 1));
    const words = (text) => [...text.matchAll(/"((?:[^"\\\\]|\\\\.)*)"/g)].map(([, word]) => word.replace(/\\\\(.)/g, (_, c) => c === "n" ? "\\n" : c).replace(/%%/g, "%"));
    const plain = (text) => text.replace(/%%/g, "%");
    writeFileSync(known(name.replace(/\\.service$/, "")), JSON.stringify({
      // Nothing connects: the tunnel only waits.
      args: words(all("ExecStart")[0] ?? "").map((word) => word.replace(/[$][$]/g, () => "$").replace('exec /usr/bin/ssh "$@"', "exec cat >/dev/null")),
      cwd: plain(all("WorkingDirectory")[0]),
      env: { HOME: process.env.HOME, XDG_RUNTIME_DIR: process.env.XDG_RUNTIME_DIR, ${temporaryName}: process.env.${temporaryName}, ...Object.fromEntries(all("Environment").flatMap(words).map((pair) => [pair.slice(0, pair.indexOf("=")), pair.slice(pair.indexOf("=") + 1)])) },
      log: plain(all("StandardError")[0]).replace("append:", ""),
      keeps: all("Restart")[0] === "always",
      group: all("KillMode")[0] !== "process",
    }));
  }
} else if (command === "enable") {
  if (!existsSync(join(units, unit))) fail(1, "Unit file " + unit + " does not exist.");
  mkdirSync(wants, { recursive: true });
  if (!lstatSync(link, { throwIfNoEntry: false })) symlinkSync(join(units, unit), link);
} else if (command === "disable") {
  if (!existsSync(join(units, unit))) fail(1, "Unit file " + unit + " does not exist.");
  rmSync(link, { force: true });
} else if (command === "start") {
  if (!existsSync(known(label))) fail(5, "Unit " + unit + " not found.");
  if (isActive()) process.exit(0);
  const told = readFileSync(known(label), "utf8");
  rmSync(at(label) + ".pid", { force: true });
  writeFileSync(at(label), told);
  const log = openSync(JSON.parse(told).log, "a", 0o600);
  const child = spawn(process.execPath, [process.argv[1], "keep", label], { detached: true, stdio: ["ignore", log, log] });
  writeFileSync(at(label) + ".keeper", String(child.pid));
  child.unref();
  while (!existsSync(at(label) + ".pid") && runs(child.pid)) await sleep(10);
} else if (command === "stop") {
  if (!existsSync(known(label)) && !isActive()) fail(5, "Unit " + unit + " not loaded.");
  const keeper = number(at(label) + ".keeper");
  if (runs(keeper)) process.kill(keeper, "SIGTERM");
  while (runs(keeper)) await sleep(20);
  for (const name of [label, label + ".pid", label + ".keeper"]) rmSync(at(name), { force: true });
} else fail(64, "Not known here: " + command);
`;

// The real programs that a release needs. Nothing else of the computer is in the PATH.
const real = ["sh", "tar", "gzip", "cat", "ln", "mv", "sleep", "ssh-keygen"];

export const placeOf = (name: string) =>
  execFileSync("/bin/sh", ["-c", `PATH=/usr/bin:/bin command -v ${name}`], {
    encoding: "utf8",
  }).trim();

function firstOf(name: string, path: string) {
  return path
    .split(delimiter)
    .map((folder) => join(folder, name))
    .find((file) => {
      try {
        accessSync(file, constants.X_OK);
        return true;
      } catch {
        return false;
      }
    });
}

// The package of Orca is outside the home and the PATH, so a test would find the real one.
const withoutOrca = `import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
const { accessSync } = fs;
const hidden = ${JSON.stringify(places.linux.paths.filter((path) => path.startsWith("/")))};
fs.accessSync = (path, ...more) => {
  if (hidden.includes(path)) throw Object.assign(Error("Hidden"), { code: "ENOENT" });
  return accessSync(path, ...more);
};
syncBuiltinESMExports();`;

export const linux: System = {
  command: "systemctl",
  text: systemctl,
  tools({ bin, script }) {
    for (const name of real) symlinkSync(placeOf(name), join(bin, name));
    script("loginctl", "echo yes");
  },
  path: (bin) => bin,
  env(root) {
    const run = join(root, "run");
    mkdirSync(run, { mode: 0o700 });
    const preload = join(root, "without-orca.mjs");
    writeFileSync(preload, withoutOrca);
    return { XDG_RUNTIME_DIR: run, NODE_OPTIONS: "--import=" + preload };
  },
  file: (home, name) =>
    join(home, `.config/systemd/user/local.ducky.${name}.service`),
  // It looks in the home of this process.
  read(file) {
    const { HOME } = process.env;
    process.env.HOME = file.split("/.config/")[0];
    try {
      return systemd.read(file.split("/").at(-1)!.replace(".service", ""));
    } finally {
      process.env.HOME = HOME;
    }
  },
  end: (label) => ["--user", "stop", label + ".service"],
  check(path, bin) {
    for (const name of ["systemctl", "loginctl"]) {
      const found = firstOf(name, path);
      // Also when the one of the fixture is a link to the real one.
      if (!found || realpathSync(found) !== join(realpathSync(bin), name))
        throw Error(`This test would start the real ${name}.`);
    }
  },
};

export const pretendLinux = (t: TestContext) => pretend(t, linux);

export const skip =
  process.platform !== "linux" && "systemd exists only on Linux";

type Installed = { home: string };

const units = (f: Installed) => join(f.home, ".config/systemd/user");
export const wants = (f: Installed) => join(units(f), "default.target.wants");

// What the folders of systemd have of Ducky, also a link whose file is gone.
export const left = (f: Installed) =>
  [units(f), wants(f)]
    .flatMap((path) => (existsSync(path) ? readdirSync(path) : []))
    .filter((name) => name.startsWith("local.ducky."));
