// The services of an account on Linux. See the types of `service.d.mts`.
import { execFile } from "node:child_process";
import {
  closeSync,
  existsSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  rmSync,
} from "node:fs";
import { homedir, userInfo } from "node:os";
import { dirname, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { promisify } from "node:util";
import { isFrom, writeFile } from "./basics.mjs";

const execute = promisify(execFile);

const folder = () => join(homedir(), ".config", "systemd", "user");
const nameOf = (label) => label + ".service";
const fileOf = (label) => join(folder(), nameOf(label));
// What `enable` makes, for the start with the computer.
const linkOf = (label) => join(folder(), "default.target.wants", nameOf(label));

// By its name, so that a test can give another one.
const systemctl = (args, options) =>
  execute("systemctl", ["--user", ...args], {
    ...options,
    env: {
      ...process.env,
      // A terminal of `su` or a job does not have it.
      XDG_RUNTIME_DIR:
        process.env.XDG_RUNTIME_DIR || `/run/user/${process.getuid?.()}`,
    },
  });

const percent = (text) => text.replace(/%/g, "%%");
const quoted = (text) =>
  `"${percent(text).replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n")}"`;
// A command also replaces variables.
const argument = (text) => quoted(text.replace(/\$/g, () => "$$"));

const plain = (text) => text.replace(/%%/g, "%");
const unquoted = (text) =>
  plain(text.replace(/\\(.)/g, (_, sign) => (sign === "n" ? "\n" : sign)));

export const unitOf = ({ label, args, cwd, env, log, keep, whole }) =>
  [
    "[Unit]",
    `Description=${label}`,
    "StartLimitIntervalSec=0",
    "",
    "[Service]",
    "Type=exec",
    `WorkingDirectory=${percent(cwd)}`,
    `ExecStart=${args.map(argument).join(" ")}`,
    ...Object.entries(env)
      .filter(([, value]) => value !== undefined)
      .map(([name, value]) => `Environment=${quoted(`${name}=${value}`)}`),
    `StandardOutput=append:${percent(log)}`,
    `StandardError=append:${percent(log)}`,
    "UMask=0077",
    "OOMPolicy=continue",
    ...(keep ? ["Restart=always", "RestartSec=10"] : ["Restart=no"]),
    // The agents that Ducky started go on after a restart. A job ends with all it started.
    `KillMode=${keep && !whole ? "process" : "control-group"}`,
    "",
    "[Install]",
    "WantedBy=default.target",
    "",
  ].join("\n");

const quotes = /"((?:[^"\\]|\\.)*)"/g;

function read(label) {
  const file = fileOf(label);
  if (!existsSync(file)) return;
  const lines = readFileSync(file, "utf8").split("\n");
  const all = (name) =>
    lines.flatMap((line) =>
      line.startsWith(name + "=") ? [line.slice(name.length + 1)] : [],
    );
  const [command] = all("ExecStart");
  if (command === undefined) throw Error(`${file} has no ExecStart.`);
  const [cwd] = all("WorkingDirectory");
  const [log] = all("StandardError");
  return {
    args: [...command.matchAll(quotes)].map(([, text]) =>
      unquoted(text).replace(/\$\$/g, () => "$"),
    ),
    cwd: cwd && plain(cwd),
    env: Object.fromEntries(
      all("Environment").flatMap((line) =>
        [...line.matchAll(quotes)].map(([, text]) => {
          const pair = unquoted(text);
          const at = pair.indexOf("=");
          return [pair.slice(0, at), pair.slice(at + 1)];
        }),
      ),
    ),
    log: log && plain(log.replace(/^append:/, "")),
  };
}

async function write(service) {
  mkdirSync(dirname(service.log), { recursive: true, mode: 0o700 });
  // systemd would make it for everybody to read.
  closeSync(openSync(service.log, "a", 0o600));
  writeFile(fileOf(service.label), unitOf(service));
}

async function start(label) {
  await systemctl(["daemon-reload"]);
  await systemctl(["enable", nameOf(label)]);
  await systemctl(["start", nameOf(label)]);
}

// Throws when systemd does not answer, because nobody knows then if the service runs.
async function state(label) {
  const asked = ["show", nameOf(label), "--property=ActiveState,MainPID"];
  const { stdout } = await systemctl(asked);
  const [, active] = /^ActiveState=(.*)$/m.exec(stdout) || [];
  if (!active) throw Error("systemctl did not say the state of " + label);
  if (["inactive", "failed"].includes(active)) return;
  const pid = Number((/^MainPID=(\d+)$/m.exec(stdout) || [])[1]);
  return pid ? { pid, env: envOf(pid) } : {};
}

// The file of the service can already have the variables of the next start.
function envOf(pid) {
  try {
    return Object.fromEntries(
      readFileSync(`/proc/${pid}/environ`, "utf8")
        .split("\0")
        .filter((pair) => pair.includes("="))
        .map((pair) => {
          const at = pair.indexOf("=");
          return [pair.slice(0, at), pair.slice(at + 1)];
        }),
    );
  } catch {
    return;
  }
}

async function stop(label, { atMost } = {}) {
  if (atMost === undefined) {
    // `systemctl stop` fails for a unit that is not loaded.
    if (!(await state(label))) return;
    await systemctl(["stop", nameOf(label)]);
    while (await state(label)) await sleep(200);
    return;
  }
  const until = Date.now() + atMost;
  try {
    if (!(await state(label))) return;
    await systemctl(["stop", nameOf(label)], { timeout: atMost });
    while (Date.now() < until && (await state(label))) await sleep(100);
  } catch {
    // The start that follows says what is wrong.
  }
}

async function forget(label) {
  const paths = [fileOf(label), linkOf(label)];
  // Also a link whose file is gone.
  if (!paths.some((path) => lstatSync(path, { throwIfNoEntry: false }))) return;
  await systemctl(["disable", nameOf(label)]).catch(() => {});
  for (const path of paths) rmSync(path, { force: true });
  await systemctl(["daemon-reload"]);
}

export function isSupported(osRelease) {
  const [id, version] = ["ID", "VERSION_ID"].map(
    (name) =>
      (new RegExp(`^${name}=["']?([^"'\\n]*)`, "m").exec(osRelease) || [])[1],
  );
  return id === "ubuntu" && isFrom(version, "24.04");
}

async function problems() {
  const { username } = userInfo();
  const answers = await systemctl(["show-environment"]).then(
    () => true,
    () => false,
  );
  const lingers = await execute("loginctl", [
    ...["show-user", username, "--property=Linger", "--value"],
  ]).then(
    ({ stdout }) => stdout.trim() === "yes",
    () => false,
  );
  return [
    ...(answers
      ? []
      : [
          "The services of your account do not answer. Sign in to this computer with this account, not with su or sudo, then try again.",
        ]),
    ...(lingers
      ? []
      : [
          `Ducky cannot start before you sign in. Run: loginctl enable-linger. It lets the services of your account start with the computer. If it is refused, run: sudo loginctl enable-linger ${username}`,
        ]),
  ];
}

export const systemd = {
  ...{ fileOf, read, write, start, stop, state, forget, problems },
};
