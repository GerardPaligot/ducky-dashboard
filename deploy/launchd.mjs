// The services of a Mac. See the types of `service.d.mts`.
import { execFile, execFileSync, spawn, spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { promisify } from "node:util";
import { isFrom, writeFile } from "./basics.mjs";

const execute = promisify(execFile);

export const domain = "gui/" + process.getuid?.();

const fileOf = (label) =>
  join(homedir(), "Library", "LaunchAgents", label + ".plist");

// Without its output, which can have private paths.
const call = (command, args) =>
  new Promise((resolve, reject) =>
    spawn(command, args, { stdio: "ignore" })
      .once("error", reject)
      .once("close", (code) =>
        code === 0
          ? resolve()
          : reject(Error(`Command failed: ${[command, ...args].join(" ")}`)),
      ),
  );

const escape = (text) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const string = (text) => `<string>${escape(text)}</string>`;

export const plistOf = ({ label, args, cwd, env, log }) =>
  `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>${string(label)}
  <key>ProgramArguments</key><array>${args.map(string).join("")}</array>
  <key>EnvironmentVariables</key><dict>${Object.entries(env)
    .map(([k, v]) => `<key>${escape(k)}</key>${string(v)}`)
    .join("")}</dict>
  <key>WorkingDirectory</key>${string(cwd)}
  <key>StandardOutPath</key>${string(log)}
  <key>StandardErrorPath</key>${string(log)}
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>10</integer>
</dict>
</plist>
`;

export const jobOf = ({ label, args, cwd, env, log }) =>
  JSON.stringify({
    Label: label,
    ProgramArguments: args,
    EnvironmentVariables: env,
    WorkingDirectory: cwd,
    StandardOutPath: log,
    StandardErrorPath: log,
    RunAtLoad: true,
  });

function read(label) {
  const file = fileOf(label);
  if (!existsSync(file)) return;
  const args = ["-convert", "json", "-o", "-", file];
  const found = JSON.parse(execFileSync("plutil", args, { encoding: "utf8" }));
  return {
    args: found.ProgramArguments ?? [],
    cwd: found.WorkingDirectory,
    env: found.EnvironmentVariables ?? {},
    log: found.StandardErrorPath,
  };
}

async function write(service) {
  const file = fileOf(service.label);
  if (service.keep) {
    mkdirSync(dirname(service.log), { recursive: true, mode: 0o700 });
    return writeFile(file, plistOf(service), (draft) =>
      execFileSync("plutil", ["-lint", "-s", draft], { encoding: "utf8" }),
    );
  }
  mkdirSync(dirname(file), { recursive: true });
  const draft = join(service.cwd, "update.plist");
  writeFileSync(draft, jobOf(service), { mode: 0o600 });
  await execute("plutil", ["-convert", "xml1", draft]);
  renameSync(draft, file);
}

const start = (label) =>
  call("launchctl", ["bootstrap", domain, fileOf(label)]);

async function state(label) {
  let text;
  try {
    const args = ["print", `${domain}/${label}`];
    text = (await execute("launchctl", args)).stdout;
  } catch {
    return;
  }
  const [, pid] = /^\tpid = (\d+)$/m.exec(text) || [];
  const [, variables] = /^\tenvironment = \{\n([^]*?)^\t\}/m.exec(text) || [];
  return {
    pid: pid && Number(pid),
    env:
      variables === undefined
        ? undefined
        : Object.fromEntries(
            [...variables.matchAll(/^\t\t(.+?) => (.*)$/gm)].map(
              ([, name, value]) => [name, value],
            ),
          ),
  };
}

const isLoaded = async (label) => (await state(label)) !== undefined;

async function stop(label, { atMost } = {}) {
  if (!(await isLoaded(label))) return;
  const ended = call("launchctl", ["bootout", `${domain}/${label}`]);
  if (atMost === undefined) {
    await ended;
    while (await isLoaded(label)) await sleep(200);
    return;
  }
  await ended.catch(() => {});
  for (let i = 0; i < atMost / 100 && (await isLoaded(label)); i++)
    await sleep(100);
}

async function forget(label) {
  rmSync(fileOf(label), { force: true });
}

async function problems() {
  const { stdout } = spawnSync("sw_vers", ["-productVersion"], {
    encoding: "utf8",
    timeout: 30000,
  });
  return isFrom(stdout, "13.5")
    ? []
    : ["macOS 13.5 or later is needed. Update macOS."];
}

export const launchd = {
  ...{ fileOf, read, write, start, stop, state, forget, problems },
};
