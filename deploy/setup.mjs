// `npm run setup`: installs Ducky as a service of this account, repairs it or removes it. This file
// runs before `npm ci` and on an old Node, so it imports only what Node has and files that do the
// same. It checks what is needed, then `setup-run.mjs` does the work.
import { spawnSync } from "node:child_process";
import {
  accessSync,
  constants,
  existsSync,
  readFileSync,
  realpathSync,
  statSync,
} from "node:fs";
import { createServer } from "node:net";
import { homedir } from "node:os";
import { delimiter, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { places, screenReader } from "../services/orca/places.mjs";
import { isFrom } from "./basics.mjs";
import { runningPort } from "./port.mjs";
import { manager } from "./service.mjs";
import { isSupported } from "./systemd.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const words = process.argv.slice(2);
const isLinux = process.platform === "linux";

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

// The command of Orca. On Linux, `orca` is often the screen reader of GNOME.
function findOrca() {
  const own = process.env.ORCA_CLI_COMMAND;
  if (!isLinux) return find(own || "orca");
  const names = own
    ? [own]
    : [
        "orca-ide",
        ...places.linux.paths.map((path) => resolve(homedir(), path)),
        "orca",
      ];
  return names
    .map(find)
    .find((path) => path && realpathSync(path) !== screenReader);
}

function gitProblem() {
  const how = `Git 2.41 or later is needed. Install it with: ${isLinux ? "sudo apt install git" : "xcode-select --install"}`;
  const git = find("git");
  if (!git) return how;
  // The one of Apple opens a window when its tools are not there.
  if (!isLinux && git === "/usr/bin/git" && !works("xcode-select", "-p"))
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
  let state;
  try {
    state = await manager.state("local.ducky.server");
  } catch (error) {
    // `problems` of the manager already says it.
    return;
  }
  // Without a new port, a service that is there keeps its own.
  if (state && !process.env.DUCKY_PORT) return;
  const port = process.env.DUCKY_PORT || "4179";
  if (!/^[1-9]\d{0,4}$/.test(port) || Number(port) > 65535)
    return "DUCKY_PORT in .env is not a port. Give a number from 1 to 65535.";
  // Ducky itself holds this one.
  if (state && [port, undefined].includes(runningPort(state))) return;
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
    ...(await manager.problems()),
    !isFrom(process.versions.node, node) &&
      `Node.js ${node} or later is needed, and this is ${process.versions.node}. Get it from https://nodejs.org`,
    gitProblem(),
    githubProblem(),
    !find("paseo") &&
      !findOrca() &&
      `Paseo or Orca is needed, with its command paseo or ${isLinux ? "orca-ide" : "orca"}. Get Paseo from https://paseo.sh or Orca from https://onorca.dev`,
    !find("claude") &&
      !find("codex") &&
      "Claude Code or Codex is needed, with its command claude or codex. Get Claude Code from https://claude.com/claude-code or Codex from https://developers.openai.com/codex",
    await portProblem(),
  ].filter((problem) => problem);
}

function isUbuntu() {
  try {
    return isSupported(readFileSync("/etc/os-release", "utf8"));
  } catch (error) {
    return false;
  }
}

async function main() {
  const [word, ...more] = words;
  // What is installed can always go.
  if (!manager || (word !== "remove" && isLinux && !isUbuntu()))
    stop(
      "Ducky works only on macOS and on Ubuntu 24.04 or later. Nothing changed.",
    );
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
      : install({ orca: isLinux ? findOrca() : undefined }));
  if (!did) process.exitCode = 1;
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
