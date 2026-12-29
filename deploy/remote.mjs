// Prepares the access from other devices: the files of the gateway in a folder of the owner,
// then the services of this Mac. It never contacts the server. `gateway` writes only the files.
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { isIP, isIPv4 } from "node:net";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { dbPath, expandHome } from "../server/config.ts";
import { servicePlist } from "../server/storage/release.ts";
import { openSettings, settingsFile } from "../server/storage/settings.ts";
import { checkFolder, writeGateway } from "./gateway.mjs";

const usage =
  "Usage: npm run remote:setup -- [gateway] [https://ducky.example.com] [user@server] [--folder <folder> --listen <address:port> --allow <address>]";

function stop(lines) {
  console.error(lines.join("\n"));
  process.exit(1);
}

// What the services of today say, for a setup from before the settings had it.
function service(name) {
  const plist = servicePlist("local.ducky." + name);
  if (!existsSync(plist)) return {};
  return JSON.parse(
    execFileSync("plutil", ["-convert", "json", "-o", "-", plist], {
      encoding: "utf8",
    }),
  );
}

function read() {
  try {
    const { positionals, values } = parseArgs({
      allowPositionals: true,
      options: {
        folder: { type: "string" },
        listen: { type: "string" },
        allow: { type: "string", multiple: true },
      },
    });
    const only = positionals[0] === "gateway";
    const [origin, server, ...more] = positionals.slice(only ? 1 : 0);
    if (more.length) throw Error("Too many values.");
    return { only, origin, server, ...values };
  } catch (error) {
    stop([error.message, usage]);
  }
}

// The same rules as in `mac-services.mjs`.
const isOrigin = (text) =>
  URL.canParse(text) &&
  text.startsWith("https://") &&
  new URL(text).origin === text;
const isServer = (text) => /^[\w.-]+@[\w.-]+$/.test(text);

function isListen(text) {
  const [address, port, ...more] = text.split(":");
  return (
    !more.length &&
    isIPv4(address) &&
    /^[1-9]\d{0,4}$/.test(port ?? "") &&
    Number(port) <= 65535
  );
}

const given = read();
const { only } = given;
const settings = openSettings(settingsFile(dbPath));
let known;
try {
  known = settings.read().remote;
} catch (error) {
  stop([error.message]);
}
const origin =
  given.origin ??
  known?.origin ??
  service("server").EnvironmentVariables?.DUCKY_PUBLIC_ORIGIN;
const server =
  given.server ?? known?.server ?? service("tunnel").ProgramArguments?.at(-1);
const folder = given.folder ?? known?.gateway?.folder;
const listen = given.listen ?? known?.gateway?.listen;
const allow = given.allow ?? known?.gateway?.allow;
const wantsGateway =
  only || [folder, listen, allow].some((value) => value !== undefined);

const problems = [];
// Without `valid`, any text is good.
function check(name, value, form, valid) {
  if (!value?.length) problems.push(`${name} is missing. Give ${form}.`);
  else if (!valid(value)) problems.push(`${name} is wrong. Give ${form}.`);
}
check("The address", origin, "https://ducky.example.com", isOrigin);
if (!only || server) check("The server", server, "user@server", isServer);
const path = folder && resolve(expandHome(folder));
if (wantsGateway) {
  check("--folder", path, "a folder outside every copy of Ducky", (at) =>
    // A link in the folder can lead back into a copy.
    [at, join(at, "deploy/gateway")].every(checkFolder),
  );
  check("--listen", listen, "an IPv4 address and a port", isListen);
  check("--allow", allow, "the address of each caller", (all) =>
    all.every((ip) => isIP(ip)),
  );
}
// The script of the services needs it, and runs last.
if (!only && !process.env.DUCKY_REPOSITORY)
  problems.push("Set DUCKY_REPOSITORY in .env first.");
if (problems.length) stop([...problems, "Nothing was written.", usage]);

if (wantsGateway) writeGateway(path, { origin, listen, allow });
else
  console.log(
    "No gateway files. Give --folder, --listen and --allow to write them.",
  );
if (server) {
  mkdirSync(dirname(dbPath), { recursive: true, mode: 0o700 });
  settings.change((now) => ({
    ...now,
    remote: {
      ...now.remote,
      ...{ origin, server },
      ...(wantsGateway && {
        gateway: { ...now.remote?.gateway, folder: path, listen, allow },
      }),
    },
  }));
} else
  console.log(
    "The values were not saved, because the server is not known. Give user@server to save them.",
  );
if (!only) {
  const script = fileURLToPath(new URL("mac-services.mjs", import.meta.url));
  const { status } = spawnSync(process.execPath, [script, origin, server], {
    stdio: "inherit",
  });
  process.exitCode = status ?? 1;
}
