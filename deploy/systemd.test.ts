import "../testing/setup.ts";
import assert from "node:assert/strict";
import { readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { folder } from "../testing/folder.ts";
import { type Service } from "./service.mjs";
import { isSupported, systemd } from "./systemd.mjs";

const label = "local.sample";

// A home of its own, and a systemctl that gives `answer` and notes its calls.
function world(t: TestContext, answer = "exit 0") {
  const home = folder("systemd");
  const calls = join(home, "calls");
  const { HOME, PATH } = process.env;
  t.after(() => Object.assign(process.env, { HOME, PATH }));
  writeFileSync(calls, "");
  writeFileSync(
    join(home, "systemctl"),
    `#!/bin/sh\necho "$*" >>'${calls}'\n${answer}\n`,
    { mode: 0o755 },
  );
  Object.assign(process.env, { HOME: home, PATH: home + ":" + PATH });
  const service: Service = {
    ...{ label, args: ["/bin/node", "x.mjs"], cwd: home, env: {} },
    ...{ log: join(home, "logs/a.log"), keep: true },
  };
  return {
    ...{ home, service },
    calls: () => readFileSync(calls, "utf8").split("\n").filter(Boolean),
    unit: () => readFileSync(systemd.fileOf(label), "utf8"),
  };
}

test("What a service has is the same after a write and a read", async (t) => {
  const { service, unit } = world(t);
  const hard = 'a b%h%%$HOME$$"c"\\n\\\nlast';
  const cwd = join(service.cwd, "a %h $b");
  const given = {
    ...{ ...service, cwd, log: join(cwd, "a %n.log") },
    args: ["/opt/a %h $b/node", hard, "", ";"],
    env: { HARD: hard, EMPTY: "", EQUAL: "a=b=c", GONE: undefined },
  };
  await systemd.write(given);
  assert.deepEqual(systemd.read(label), {
    ...{ args: given.args, cwd, log: given.log },
    env: { HARD: hard, EMPTY: "", EQUAL: "a=b=c" },
  });
  // As systemd has to read it.
  assert.match(
    unit(),
    /^ExecStart="\/opt\/a %%h \$\$b\/node" "a b%%h%%%%\$\$HOME\$\$\$\$\\"c\\"\\\\n\\\\\\nlast" "" ";"$/m,
  );
  assert.match(unit(), /^Environment="HARD=a b%%h%%%%\$HOME\$\$\\"c\\"/m);
  assert.doesNotMatch(unit(), /GONE/);
  for (const file of [systemd.fileOf(label), given.log])
    assert.equal(statSync(file).mode & 0o777, 0o600);
});

test("A service comes back and leaves its agents, and a job does neither", async (t) => {
  const { service, unit } = world(t);
  await systemd.write(service);
  assert.match(
    unit(),
    /^Restart=always\nRestartSec=10\nKillMode=process\n\n\[Install\]\nWantedBy=default\.target\n$/m,
  );
  // Such as the tunnel, whose first process is not SSH.
  await systemd.write({ ...service, whole: true });
  assert.match(
    unit(),
    /^Restart=always\nRestartSec=10\nKillMode=control-group\n\n/m,
  );
  await systemd.write({ ...service, keep: false });
  assert.match(unit(), /^Restart=no\nKillMode=control-group\n\n/m);
  assert.doesNotMatch(unit(), /RestartSec/);
});

test("A file without a command cannot be read, and no file is no service", async (t) => {
  const { service } = world(t);
  assert.equal(systemd.read(label), undefined);
  await systemd.write(service);
  writeFileSync(systemd.fileOf(label), "[Service]\n");
  assert.throws(() => systemd.read(label), /ExecStart/);
});

test("Only a unit that runs is stopped", async (t) => {
  const f = world(t, 'printf "MainPID=0\\nActiveState=inactive\\n"');
  await systemd.stop(label);
  await systemd.stop(label, { atMost: 1000 });
  assert.ok(f.calls().length);
  for (const call of f.calls()) assert.match(call, /^--user show /);
});

test("Without an answer, nobody says that a service is stopped", async (t) => {
  const f = world(t, "exit 1");
  await assert.rejects(systemd.state(label));
  await assert.rejects(systemd.stop(label));
  // A job of before must not hold the next one.
  await systemd.stop(label, { atMost: 1000 });
  assert.ok(f.calls().every((call) => call.startsWith("--user show ")));
});

test("Ubuntu 24.04 and later is supported, and nothing else", () => {
  const release = (id: string, version: string) =>
    `NAME="Sample"\nVERSION_ID="${version}"\nID=${id}\nID_LIKE=debian\n`;
  for (const version of ["24.04", "24.10", "26.04"])
    assert.ok(isSupported(release("ubuntu", version)), version);
  assert.ok(!isSupported(release("ubuntu", "22.04")));
  assert.ok(!isSupported(release("debian", "26.04")));
  assert.ok(!isSupported('ID="linuxmint"\nVERSION_ID="24.04"\n'));
  assert.ok(!isSupported(""));
});
