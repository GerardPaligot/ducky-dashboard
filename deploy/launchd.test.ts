import "../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { jobOf, plistOf } from "./launchd.mjs";
import { managerOf } from "./service.mjs";

// The texts are those of before the services had a layer. A Mac must not see a change.

test("The file of the server on a Mac is the one of before", () => {
  assert.equal(
    plistOf({
      label: "local.ducky.server",
      args: [
        "/usr/local/bin/node",
        "/Users/someone/.ducky/current/node_modules/tsx/dist/cli.mjs",
        "server/index.ts",
      ],
      cwd: "/Users/someone/.ducky/current",
      env: { PATH: "/bin:/a & <b>", DUCKY_PORT: "4199" },
      log: "/Users/someone/.ducky/server.log",
    }),
    `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>local.ducky.server</string>
  <key>ProgramArguments</key><array><string>/usr/local/bin/node</string><string>/Users/someone/.ducky/current/node_modules/tsx/dist/cli.mjs</string><string>server/index.ts</string></array>
  <key>EnvironmentVariables</key><dict><key>PATH</key><string>/bin:/a &amp; &lt;b&gt;</string><key>DUCKY_PORT</key><string>4199</string></dict>
  <key>WorkingDirectory</key><string>/Users/someone/.ducky/current</string>
  <key>StandardOutPath</key><string>/Users/someone/.ducky/server.log</string>
  <key>StandardErrorPath</key><string>/Users/someone/.ducky/server.log</string>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>10</integer>
</dict>
</plist>
`,
  );
});

test("The file of the tunnel on a Mac is the one of before", () => {
  assert.equal(
    plistOf({
      label: "local.ducky.tunnel",
      args: [
        "/bin/sh",
        "-c",
        'while echo; do sleep 5; done | exec /usr/bin/ssh "$@"',
        ...["tunnel", "-T", "-R", "127.0.0.1:4180:127.0.0.1:4190"],
        "user@server",
      ],
      cwd: "/Users/someone/.ducky",
      env: {},
      log: "/Users/someone/.ducky/tunnel.log",
    }),
    `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>local.ducky.tunnel</string>
  <key>ProgramArguments</key><array><string>/bin/sh</string><string>-c</string><string>while echo; do sleep 5; done | exec /usr/bin/ssh "$@"</string><string>tunnel</string><string>-T</string><string>-R</string><string>127.0.0.1:4180:127.0.0.1:4190</string><string>user@server</string></array>
  <key>EnvironmentVariables</key><dict></dict>
  <key>WorkingDirectory</key><string>/Users/someone/.ducky</string>
  <key>StandardOutPath</key><string>/Users/someone/.ducky/tunnel.log</string>
  <key>StandardErrorPath</key><string>/Users/someone/.ducky/tunnel.log</string>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>10</integer>
</dict>
</plist>
`,
  );
});

test("The job of an update on a Mac is the one of before", () => {
  assert.equal(
    jobOf({
      label: "local.ducky.update",
      args: ["/usr/local/bin/node", "release.mjs", "update", "one"],
      cwd: "/Users/someone/.ducky",
      env: { PATH: "/bin", HOME: "/Users/someone" },
      log: "/Users/someone/.ducky/update-output.log",
    }),
    '{"Label":"local.ducky.update","ProgramArguments":["/usr/local/bin/node","release.mjs","update","one"],"EnvironmentVariables":{"PATH":"/bin","HOME":"/Users/someone"},"WorkingDirectory":"/Users/someone/.ducky","StandardOutPath":"/Users/someone/.ducky/update-output.log","StandardErrorPath":"/Users/someone/.ducky/update-output.log","RunAtLoad":true}',
  );
});

test("Only a Mac and Linux have services", () => {
  assert.match(
    managerOf("darwin")!.fileOf("local.sample"),
    /\/Library\/LaunchAgents\/local\.sample\.plist$/,
  );
  assert.match(
    managerOf("linux")!.fileOf("local.sample"),
    /\/\.config\/systemd\/user\/local\.sample\.service$/,
  );
  assert.equal(managerOf("win32"), undefined);
});
