// The macOS services of Ducky: their names, their files and their state. Nothing else writes
// them. `mac-services.mjs` did it for older versions, which compare that file with their own.
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { servicePlist } from "../server/storage/release.ts";

export const labels = {
  server: "local.ducky.server",
  tunnel: "local.ducky.tunnel",
};
export const live = join(homedir(), ".ducky");
// `npm run release` puts the live version there.
const current = join(live, "current");
export const domain = "gui/" + process.getuid?.();
// The gateway on the server forwards to this port. The Mac may use another one.
const gatewayPort = 4180;
const silence = 20;

export const key = join(homedir(), ".ssh", "ducky_tunnel");

// How `release.mjs` ends when a launch or a message did not finish, so it stopped nothing.
export const stillSending = 3;

export const files = () => ({
  server: servicePlist(labels.server),
  tunnel: servicePlist(labels.tunnel),
});

const run = (command, args, options) =>
  execFileSync(command, args, { encoding: "utf8", ...options });

// What the file of a service says. Undefined without a file.
export function readService(name) {
  const file = files()[name];
  return existsSync(file)
    ? JSON.parse(run("plutil", ["-convert", "json", "-o", "-", file]))
    : undefined;
}

// What launchd says of a service. Undefined when it is not loaded.
export function printed(label) {
  try {
    return run("launchctl", ["print", `${domain}/${label}`], {
      stdio: ["ignore", "pipe", "ignore"],
    });
  } catch {
    return;
  }
}

export const isLoaded = (label) => printed(label) !== undefined;

export async function unload(label) {
  if (!isLoaded(label)) return;
  run("launchctl", ["bootout", `${domain}/${label}`], { stdio: "ignore" });
  while (isLoaded(label)) await sleep(200);
}

export const load = (name) =>
  run("launchctl", ["bootstrap", domain, files()[name]], { stdio: "ignore" });

// A file that is not complete never takes the place of the other one.
export function writeFile(file, text, check = () => {}) {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const draft = file + ".new";
  try {
    writeFileSync(draft, text, { mode: 0o600 });
    check(draft);
    renameSync(draft, file);
  } finally {
    rmSync(draft, { force: true });
  }
}

const escape = (text) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const string = (text) => `<string>${escape(text)}</string>`;

function write(name, cwd, args, env = {}) {
  const log = string(join(live, name + ".log"));
  mkdirSync(live, { recursive: true, mode: 0o700 });
  writeFile(
    files()[name],
    `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>${string(labels[name])}
  <key>ProgramArguments</key><array>${args.map(string).join("")}</array>
  <key>EnvironmentVariables</key><dict>${Object.entries(env)
    .map(([k, v]) => `<key>${escape(k)}</key>${string(v)}`)
    .join("")}</dict>
  <key>WorkingDirectory</key>${string(cwd)}
  <key>StandardOutPath</key>${log}
  <key>StandardErrorPath</key>${log}
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>10</integer>
</dict>
</plist>
`,
    (draft) => run("plutil", ["-lint", "-s", draft]),
  );
}

const passed = [
  "DUCKY_ORCHESTRATORS",
  "DUCKY_DB",
  "DUCKY_PORT",
  "DUCKY_REMOTE_PORT",
  "DUCKY_ASANA_WORKSPACE",
  "DUCKY_PUBLIC_ORIGIN",
  "ORCA_CLI_COMMAND",
];

// npm adds these for a script. They are in a folder that can go.
const isOfNpm = (folder) =>
  /(^|\/)(node_modules\/\.bin|node-gyp-bin)\/?$/.test(folder);

// The variables of the server: those that its file has, then those that are given now. A
// secret is never one of them, because the file is not made for it.
export function serverEnv(old, given) {
  const all = {
    ...old,
    ...Object.fromEntries(
      passed.flatMap((name) => (given[name] ? [[name, given[name]]] : [])),
    ),
    PATH: (given.PATH ?? "")
      .split(":")
      .filter((folder) => folder && !isOfNpm(folder))
      .join(":"),
  };
  return Object.fromEntries(
    Object.entries(all).filter(([name]) => !name.startsWith("ASANA_")),
  );
}

export const writeServer = (env) =>
  write(
    "server",
    current,
    [
      process.execPath,
      join(current, "node_modules/tsx/dist/cli.mjs"),
      "server/index.ts",
    ],
    env,
  );

// The tunnel of today with another port of this Mac. One that somebody else wrote, or that has
// this port, stays.
export function moveTunnel(localPort = String(gatewayPort)) {
  const { ProgramArguments: args = [] } = readService("tunnel");
  const start = `127.0.0.1:${gatewayPort}:127.0.0.1:`;
  const forward = args.find((text) => text.startsWith(start));
  if (forward && forward !== start + localPort)
    writeTunnel(args.at(-1), localPort);
}

// Gives the line that the server of the owner needs.
export function writeTunnel(server, localPort = String(gatewayPort)) {
  mkdirSync(dirname(key), { recursive: true, mode: 0o700 });
  if (!existsSync(key))
    run("ssh-keygen", [
      ...["-q", "-t", "ed25519", "-N", "", "-C", "ducky-tunnel", "-f", key],
    ]);
  // The server closes the tunnel when these lines stop, which frees the port
  // for the next connection after the Mac sleeps.
  // macOS keeps /bin/sh out of Documents, so the tunnel does not start there.
  write("tunnel", live, [
    "/bin/sh",
    "-c",
    'while echo; do sleep 5; done | exec /usr/bin/ssh "$@"',
    "tunnel",
    "-T",
    ...[
      "BatchMode=yes",
      "IdentitiesOnly=yes",
      "StrictHostKeyChecking=yes",
      "ExitOnForwardFailure=yes",
      "ConnectTimeout=8",
      "ServerAliveInterval=5",
      "ServerAliveCountMax=3",
    ].flatMap((option) => ["-o", option]),
    "-i",
    key,
    "-R",
    `127.0.0.1:${gatewayPort}:127.0.0.1:${localPort}`,
    server,
  ]);
  const watchdog = `exec bash -c 'while read -r -t ${silence} _; do :; done; kill $PPID'`;
  // permitopen has no "none" here, so it names a port nothing listens on.
  const limits = `restrict,port-forwarding,permitlisten="127.0.0.1:${gatewayPort}",permitopen="127.0.0.1:1",command="${watchdog}"`;
  return `${limits} ${readFileSync(key + ".pub", "utf8").trim()}`;
}
