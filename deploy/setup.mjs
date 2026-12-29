// `npm run setup`: installs Ducky as a service of this Mac, repairs it or removes it. This file
// runs before `npm ci` and on an old Node, so it imports only what Node has and `port.mjs`. It
// checks what is needed, then `setup-run.mjs` does the work.
import { spawnSync } from "node:child_process";
import {
  accessSync,
  constants,
  existsSync,
  readFileSync,
  statSync,
} from "node:fs";
import { createServer } from "node:net";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";
import { runningPort } from "./port.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const words = process.argv.slice(2);

const usage = `Usage: npm run setup [-- remove | -- launcher <service> <path> <skill> | -- launcher <service> public]`;

function stop(...lines) {
  console.error(lines.join("\n"));
  process.exit(1);
}

const run = (command, ...args) =>
  spawnSync(command, args, { encoding: "utf8", timeout: 30000 });
const works = (...args) => run(...args).status === 0;

// The full path of a program, or undefined.
function find(name) {
  const places = name.includes("/")
    ? [name]
    : (process.env.PATH || "")
        .split(delimiter)
        .filter((folder) => folder)
        .map((folder) => join(folder, name));
  return places.find((path) => {
    try {
      accessSync(path, constants.X_OK);
      return statSync(path).isFile();
    } catch (error) {
      return false;
    }
  });
}

const numbers = (text) =>
  (String(text).match(/\d+(\.\d+)*/) || ["0"])[0].split(".").map(Number);

function isFrom(version, least) {
  const [have, need] = [numbers(version), numbers(least)];
  for (let i = 0; i < need.length; i++) {
    const more = (have[i] || 0) - need[i];
    if (more) return more > 0;
  }
  return true;
}

function gitProblem() {
  const how =
    "Git 2.41 or later is needed. Install it with: xcode-select --install";
  const git = find("git");
  // The one of Apple opens a window when its tools are not there.
  if (!git || (git === "/usr/bin/git" && !works("xcode-select", "-p")))
    return how;
  return isFrom(run(git, "--version").stdout, "2.41") ? undefined : how;
}

function githubProblem() {
  if (!find("gh") || !works("gh", "--version"))
    return "The GitHub CLI gh is needed. Install it from https://cli.github.com, then run: gh auth login";
  return works("gh", "auth", "status")
    ? undefined
    : "The GitHub CLI gh is not signed in. Run: gh auth login";
}

async function portProblem() {
  const label = `gui/${process.getuid()}/local.ducky.server`;
  const { status, stdout } = run("launchctl", "print", label);
  // Without a new port, a service that is there keeps its own.
  if (status === 0 && !process.env.DUCKY_PORT) return;
  const port = process.env.DUCKY_PORT || "4179";
  if (!/^[1-9]\d{0,4}$/.test(port) || Number(port) > 65535)
    return "DUCKY_PORT in .env is not a port. Give a number from 1 to 65535.";
  // Ducky itself holds this one.
  if (status === 0 && [port, undefined].includes(runningPort(stdout))) return;
  const isFree = await new Promise((resolve) => {
    const server = createServer();
    server.once("error", () => resolve(false));
    server.listen(Number(port), "127.0.0.1", () =>
      server.close(() => resolve(true)),
    );
  });
  return isFree
    ? undefined
    : `Another program uses the port ${port}. Stop it, or set DUCKY_PORT in .env.`;
}

async function problems() {
  const node = readFileSync(join(root, ".nvmrc"), "utf8").trim();
  return [
    !isFrom(run("sw_vers", "-productVersion").stdout, "13.5") &&
      "macOS 13.5 or later is needed. Update macOS.",
    !isFrom(process.versions.node, node) &&
      `Node.js ${node} or later is needed, and this is ${process.versions.node}. Get it from https://nodejs.org`,
    gitProblem(),
    githubProblem(),
    !find("paseo") &&
      !find(process.env.ORCA_CLI_COMMAND || "orca") &&
      "Paseo or Orca is needed, with its command paseo or orca. Get Paseo from https://paseo.sh or Orca from https://onorca.dev",
    !find("claude") &&
      !find("codex") &&
      "Claude Code or Codex is needed, with its command claude or codex. Get Claude Code from https://claude.com/claude-code or Codex from https://developers.openai.com/codex",
    await portProblem(),
  ].filter((problem) => problem);
}

async function main() {
  if (process.platform !== "darwin")
    stop("Ducky works only on macOS for now. Nothing changed.");
  const [word, ...more] = words;
  const isKnown =
    word === undefined ||
    (word === "remove" && !more.length) ||
    (word === "launcher" &&
      (more.length === 3 || (more.length === 2 && more[1] === "public")));
  if (!isKnown) stop(usage);
  const env = join(root, ".env");
  // What the terminal gives wins.
  if (existsSync(env) && process.loadEnvFile) process.loadEnvFile(env);
  if (word !== "remove") {
    const found = await problems();
    if (found.length) stop(...found, "Nothing changed.");
  }
  if (!existsSync(join(root, "node_modules"))) {
    const { status } = spawnSync("npm", ["ci"], {
      cwd: root,
      stdio: "inherit",
    });
    if (status !== 0)
      stop("npm ci failed, and its output says why. Nothing changed.");
  }
  const { install, launcher, remove } = await import("./setup-run.mjs");
  const did = await (word === "remove"
    ? remove()
    : word === "launcher"
      ? launcher(...more)
      : install());
  if (!did) process.exitCode = 1;
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
