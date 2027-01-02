import "../testing/setup.ts";
import { folder } from "../testing/folder.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { devicesBeside, doorsOf } from "../command/doors.ts";
import { gitId } from "../server/storage/release.ts";

const root = fileURLToPath(new URL("..", import.meta.url));
const script = fileURLToPath(new URL("remote.mjs", import.meta.url));
const origin = "https://ducky.example.com";
const server = "user@server";
const listen = "192.0.2.1:4181";
const caller = "198.51.100.2";
const files = ["compose.yaml", "gateway.conf", "offline.html"];
const template = (name: string) =>
  readFileSync(join(root, "deploy/gateway", name), "utf8");

// Linux refuses the command, but its rules for the values are the same everywhere. So there,
// the command believes that it is on a Mac.
const asMac =
  process.platform === "linux"
    ? [
        "--import",
        `data:text/javascript,Object.defineProperty(process,"platform",{value:"darwin"})`,
      ]
    : [];

function world() {
  const home = folder("remote");
  // Outside the home, to see what is written in each.
  const target = join(folder("private"), "new");
  const settings = join(home, ".ducky/settings.json");
  const { DUCKY_DB, ...env } = process.env;
  return {
    home,
    target,
    settings,
    run(...args: string[]) {
      assert.notEqual(home, homedir());
      const { status, stderr, stdout } = spawnSync(
        process.execPath,
        [...asMac, script, ...args],
        { env: { ...env, HOME: home }, encoding: "utf8" },
      );
      return { status, out: stdout, err: stderr };
    },
    file: (name: string) =>
      readFileSync(join(target, "deploy/gateway", name), "utf8"),
    saved: () => JSON.parse(readFileSync(settings, "utf8")),
    save(value: unknown) {
      mkdirSync(join(home, ".ducky"), { recursive: true });
      writeFileSync(settings, JSON.stringify(value));
    },
    // Neither the files nor the settings.
    untouched: () => !existsSync(target) && !existsSync(settings),
  };
}

const options = (target: string) => [
  ...["--folder", target, "--listen", listen, "--allow", caller],
];

test("The files of the gateway have the values, and nothing else changes", () => {
  const w = world();
  const done = w.run("gateway", origin, server, ...options(w.target));
  assert.equal(done.status, 0, done.err);
  assert.deepEqual(readdirSync(join(w.target, "deploy/gateway")).sort(), files);
  assert.equal(
    w.file("gateway.conf"),
    template("gateway.conf")
      .replace("GATEWAY_ADDRESS:GATEWAY_PORT", listen)
      .replace("GATEWAY_CALLER", caller)
      .replace("GATEWAY_HOST", "ducky.example.com"),
  );
  assert.match(w.file("compose.yaml"), /nc, -z, 192\.0\.2\.1, "4181"\]/);
  assert.equal(w.file("offline.html"), template("offline.html"));
  assert.equal(done.out.match(/^written /gm)?.length, 3);
  assert.deepEqual(w.saved(), {
    remote: {
      ...{ origin, server },
      gateway: { folder: w.target, listen, allow: [caller] },
    },
  });
  // Nothing of the services.
  assert.deepEqual(readdirSync(w.home), [".ducky"]);

  // The next run has them already.
  const again = w.run("gateway");
  assert.equal(again.status, 0, again.err);
  assert.equal(again.out.match(/^same /gm)?.length, 3);
  assert.doesNotMatch(again.out, /written/);
});

test("Several callers get one line each", () => {
  const w = world();
  const done = w.run(
    ...["gateway", "https://ducky.example.org:8443", server],
    ...["--folder", w.target, "--listen", "192.0.2.9:80"],
    ...["--allow", caller, "--allow", "198.51.100.3"],
  );
  assert.equal(done.status, 0, done.err);
  const text = w.file("gateway.conf");
  assert.match(
    text,
    /\n {8}allow 198\.51\.100\.2;\n {8}allow 198\.51\.100\.3;\n {8}deny all;/,
  );
  assert.match(text, /listen 192\.0\.2\.9:80;/);
  assert.match(text, /Host ducky\.example\.org:8443;/);
  assert.doesNotMatch(text + w.file("compose.yaml"), /GATEWAY_/);
});

test("Each value that is missing or wrong is named, and nothing is written", () => {
  const w = world();
  const none = w.run("gateway");
  assert.equal(none.status, 1);
  for (const name of ["The address", "--folder", "--listen", "--allow"])
    assert.match(none.err, new RegExp(`^${name} is missing`, "m"));
  assert.doesNotMatch(none.err, /The server/);
  // All of them count once one is given, also without the word `gateway`.
  const some = w.run(origin, server, "--listen", listen);
  assert.equal(some.status, 1);
  assert.match(some.err, /--folder is missing[^]*--allow is missing/);
  assert.match(some.err, /Run npm run setup first/);
  assert.match(w.run().err, /The server is missing/);
  for (const [name, ...args] of [
    ["The address", "http://ducky.example.com", server],
    ["The address", origin + "/", server],
    ["The server", origin, "server"],
    ["--listen", origin, server, "--listen", "4181"],
    ["--listen", origin, server, "--listen", "192.0.2.1:65536"],
    ["--listen", origin, server, "--listen", "192.0.2.1:0"],
    ["--listen", origin, server, "--listen", "192.0.2.300:80"],
    ["--listen", origin, server, "--listen", "192.0.2.1:80:90"],
    ["--allow", origin, server, "--allow", "example"],
    ["--allow", origin, server, "--allow", caller, "--allow", "1; allow all"],
  ]) {
    const { err, status } = w.run(
      "gateway",
      ...args.slice(0, 2),
      ...options(w.target),
      ...args.slice(2),
    );
    // The last `--listen` counts, and each `--allow`.
    assert.equal(status, 1, args.join(" "));
    assert.match(err, new RegExp(`^${name} is wrong`, "m"));
    assert.equal(err.match(/ is (wrong|missing)/g)?.length, 1);
  }
  assert.match(w.run("gateway", "--unknown").err, /Usage/);
  assert.match(w.run("gateway", origin, server, "more").err, /Usage/);
  assert.ok(w.untouched());
});

test("A folder in a copy of Ducky is refused, also through a link", () => {
  const w = world();
  const copy = folder("copy");
  mkdirSync(join(copy, "deploy"));
  writeFileSync(join(copy, "deploy/mac-services.mjs"), "");
  const links = folder("links");
  symlinkSync(copy, join(links, "copy"));
  symlinkSync(join(copy, "deploy"), join(links, "deploy"));
  // Only the folder of the files leads there.
  const mine = folder("mine");
  mkdirSync(join(mine, "deploy"));
  symlinkSync(copy, join(mine, "deploy/gateway"));
  symlinkSync(join(copy, "deploy"), join(mine, "inside"));
  for (const target of [
    ...[root, join(root, "private/new"), copy, join(copy, "a/b")],
    ...[join(links, "copy/new"), join(mine, "inside/new"), links, mine],
  ]) {
    const { err, status } = w.run(
      "gateway",
      origin,
      server,
      ...options(target),
    );
    assert.equal(status, 1, target);
    assert.match(err, /^--folder is wrong/m);
  }
  assert.ok(w.untouched());
  assert.deepEqual(readdirSync(copy, { recursive: true }).sort(), [
    "deploy",
    "deploy/mac-services.mjs",
  ]);
  assert.equal(existsSync(join(root, "private")), false);
});

test("What the settings have stays, and stands for what is not given", () => {
  const w = world();
  const gateway = { folder: w.target, listen, allow: [caller], later: 1 };
  w.save({
    ...{ launcher: "sample", updates: { repository: "sample/ducky" } },
    remote: { origin, server, gateway, later: 2 },
  });
  const done = w.run("gateway", "--listen", "192.0.2.7:81");
  assert.equal(done.status, 0, done.err);
  assert.match(w.file("gateway.conf"), /listen 192\.0\.2\.7:81;/);
  assert.deepEqual(w.saved(), {
    ...{ launcher: "sample", updates: { repository: "sample/ducky" } },
    remote: {
      ...{ origin, server, later: 2 },
      gateway: { ...gateway, listen: "192.0.2.7:81" },
    },
  });
  writeFileSync(w.settings, "{");
  assert.match(w.run("gateway").err, /cannot read settings\.json/);
  assert.equal(readFileSync(w.settings, "utf8"), "{");
});

test("The folder can start with the home, and an unknown server saves nothing", () => {
  const w = world();
  const done = w.run("gateway", origin, ...options("~/private"));
  assert.equal(done.status, 0, done.err);
  assert.match(done.out, /The values were not saved/);
  assert.equal(existsSync(w.settings), false);
  assert.deepEqual(
    readdirSync(join(w.home, "private/deploy/gateway")).sort(),
    files,
  );
});

const skip = process.platform !== "darwin" && "plutil exists only on macOS";
test("The services of today give the address and the server", { skip }, () => {
  const w = world();
  const agents = join(w.home, "Library/LaunchAgents");
  mkdirSync(agents, { recursive: true });
  const plist = (name: string, content: string) =>
    writeFileSync(
      join(agents, `local.ducky.${name}.plist`),
      `<?xml version="1.0" encoding="UTF-8"?>\n<plist version="1.0"><dict>${content}</dict></plist>`,
    );
  plist(
    "server",
    `<key>EnvironmentVariables</key><dict><key>DUCKY_PUBLIC_ORIGIN</key><string>${origin}</string></dict>`,
  );
  // Without the tunnel, the server is not known.
  const some = w.run("gateway", ...options(w.target));
  assert.equal(some.status, 0, some.err);
  assert.match(some.out, /not saved/);
  plist(
    "tunnel",
    `<key>ProgramArguments</key><array><string>-R</string><string>${server}</string></array>`,
  );
  assert.equal(w.run("gateway", ...options(w.target)).status, 0);
  const { gateway, ...remote } = w.saved().remote;
  assert.deepEqual(remote, { origin, server });
  assert.equal(gateway.folder, w.target);
});

test(
  "Without the word gateway, the services are prepared too",
  { skip },
  () => {
    const w = world();
    const run = (...args: string[]) =>
      spawnSync(process.execPath, [script, ...args], {
        env: {
          ...process.env,
          HOME: w.home,
          DUCKY_DB: "",
          ...{ DUCKY_PORT: "", ORCA_CLI_COMMAND: "" },
          ASANA_ACCESS_TOKEN: "sample-token",
          // As npm gives it to a script.
          PATH: [
            join(root, "node_modules/.bin"),
            "/sample/npm/bin/node-gyp-bin",
            process.env.PATH,
          ].join(":"),
        },
        encoding: "utf8",
      });
    const none = run(origin, server);
    assert.equal(none.status, 1);
    assert.match(none.stderr, /Run npm run setup first/);
    assert.ok(w.untouched());
    const agents = join(w.home, "Library/LaunchAgents");
    const service = join(agents, "local.ducky.server.plist");
    mkdirSync(agents, { recursive: true });
    // One of before, with what only a return to an older version needs.
    writeFileSync(
      service,
      `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict><key>EnvironmentVariables</key><dict>
<key>DUCKY_REPOSITORY</key><string>/sample</string>
<key>DUCKY_PORT</key><string>4199</string>
<key>PATH</key><string>/old</string>
</dict></dict></plist>`,
    );
    const plain = run(origin, server);
    assert.equal(plain.status, 0, plain.stderr);
    const read = (file: string) =>
      JSON.parse(
        execFileSync("plutil", ["-convert", "json", "-o", "-", file], {
          encoding: "utf8",
        }),
      );
    const { PATH, ...variables } = read(service).EnvironmentVariables;
    assert.deepEqual(variables, {
      ...{ DUCKY_REPOSITORY: "/sample", DUCKY_PORT: "4199" },
      DUCKY_PUBLIC_ORIGIN: origin,
    });
    assert.doesNotMatch(PATH, /node_modules\/\.bin|node-gyp-bin/);
    assert.equal(statSync(service).mode & 0o777, 0o600);
    const { ProgramArguments: tunnel } = read(
      join(agents, "local.ducky.tunnel.plist"),
    );
    assert.deepEqual(tunnel.slice(-2), [
      "127.0.0.1:4180:" + devicesBeside(doorsOf(undefined, w.home).dashboard),
      server,
    ]);
    // The line for the server, then the command that starts both.
    assert.match(
      plain.stdout,
      /restrict,port-forwarding,permitlisten="127\.0\.0\.1:4180".*ssh-ed25519[^]*npm run setup/,
    );
    assert.equal(
      readFileSync(join(w.home, ".ducky/services"), "utf8"),
      gitId(join(root, "deploy/mac-services.mjs")),
    );
    assert.match(plain.stdout, /^No gateway files\. Give --folder/);
    assert.match(plain.stdout, /Prepared, not started/);
    assert.deepEqual(w.saved(), { remote: { origin, server } });
    assert.deepEqual(readdirSync(join(w.home, "Library/LaunchAgents")).sort(), [
      "local.ducky.server.plist",
      "local.ducky.tunnel.plist",
    ]);
    const both = run(...options(w.target));
    assert.equal(both.status, 0, both.stderr);
    assert.match(both.stdout, /^written [^]*Prepared, not started/);
    assert.match(w.file("gateway.conf"), /Host ducky\.example\.com;/);
  },
);
