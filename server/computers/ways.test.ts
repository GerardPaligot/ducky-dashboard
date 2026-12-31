import "../../testing/setup.ts";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import { filesIn, savePairing } from "../../command/joined-files.ts";
import { folder } from "../../testing/folder.ts";
import { openWorld } from "../relay/dishonest.fixture.ts";
import { ComputerAway, ComputerSlow } from "./away.ts";
import { computer, until } from "./helper.fixture.ts";
import { openJoined } from "./joined.ts";
import { createLink, defaults, type Link } from "./link.ts";
import { lossy, relayed, ways, wayTo } from "./ways.fixture.ts";
import { type Way } from "./way.ts";

// What happens to a command when the connection does not hold, with the real helper.

const times = { ...defaults, retries: [0.05] };

function follow(t: TestContext, way: Way, more: Partial<typeof defaults> = {}) {
  const events = { changed() {}, connected() {} };
  const link = createLink(computer, way, events, { ...times, ...more });
  t.after(() => link.close());
  return link;
}

const isReady = (link: Link) =>
  until(() => link.state().kind === "ready", "ready");
const isAway = (link: Link) =>
  until(() => link.state().kind !== "ready", "away");

const homeOf = () => realpathSync(folder("home"));

// Writes one line when it begins, and one when it ends.
const script = `echo began >> "$1"; while [ ! -e "$1.go" ]; do sleep 0.05; done; echo ended >> "$1"`;
const start = (link: Link, file: string) =>
  link.run({ argv: ["sh", "-c", script, "sh", file] });
const textIn = (file: string) =>
  existsSync(file) ? readFileSync(file, "utf8") : "";
const parentOf = async (link: Link) =>
  Number((await link.run({ argv: ["sh", "-c", "echo $PPID"] })).stdout);

const runs = (pid: number) => {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
};

for (const name of ways) {
  test(`${name}: an answer that is lost before the command leaves nothing, and it is not sent again`, async (t) => {
    const home = homeOf();
    const { now, way } = lossy(await wayTo(t, name, home));
    const link = follow(t, way);
    await isReady(link);
    const file = join(home, "work");
    now.drops = true;
    const lost = assert.rejects(start(link, file), ComputerAway);
    now.cut();
    await lost;
    now.drops = false;
    await isReady(link);
    // It answers the next question, and the lost one never ran.
    assert.equal((await link.run({ argv: ["echo", "yes"] })).stdout, "yes\n");
    assert.equal(textIn(file), "");
  });

  test(`${name}: an answer that is lost after the command began lets it end, once`, async (t) => {
    const home = homeOf();
    const { now, way } = lossy(await wayTo(t, name, home));
    const link = follow(t, way);
    await isReady(link);
    const file = join(home, "work");
    const lost = assert.rejects(start(link, file), ComputerAway);
    await until(() => textIn(file) === "began\n", "it began");
    now.cut();
    await lost;
    await isReady(link);
    writeFileSync(file + ".go", "");
    await until(() => textIn(file).endsWith("ended\n"), "it ended");
    assert.equal(textIn(file), "began\nended\n");
  });

  test(`${name}: a helper that is only slow answers the next question on the same connection`, async (t) => {
    const home = homeOf();
    const link = follow(t, await wayTo(t, name, home), { answers: 400 });
    await isReady(link);
    const { since } = link.state();
    const pid = await parentOf(link);
    process.kill(pid, "SIGSTOP");
    t.after(() => runs(pid) && process.kill(pid, "SIGCONT"));
    await assert.rejects(link.disk.infos([home]), ComputerSlow);
    process.kill(pid, "SIGCONT");
    await until(
      () =>
        link.disk.infos([home]).then(
          () => true,
          () => false,
        ),
      "an answer",
    );
    assert.deepEqual([link.state().kind, link.state().since], ["ready", since]);
  });
}

test("a computer that slept in the middle of a start ends it once, and comes back", async (t) => {
  const home = homeOf();
  // The program of the service has its usual times, so this side has them too.
  const world = await openWorld(t, { times: {} });
  const saved = await world.pair("Studio", "run");
  savePairing(filesIn(home), saved);
  const env = {
    PATH: process.env.PATH,
    HOME: home,
    TMPDIR: process.env.TMPDIR,
  };
  const service = spawn(
    process.execPath,
    ["--import", "tsx", "command/joined.ts"],
    { env, stdio: "ignore" },
  );
  t.after(async () => {
    if (service.exitCode !== null) return;
    service.kill("SIGCONT");
    service.kill("SIGTERM");
    await once(service, "exit");
  });
  const joined = openJoined(world.ducky());
  t.after(joined.close);
  const link = follow(t, joined.way(saved.id));
  await isReady(link);
  const helper = await parentOf(link);
  const file = join(home, "work");
  const lost = assert.rejects(start(link, file), ComputerAway);
  await until(() => textIn(file) === "began\n", "it began");
  for (const pid of [service.pid!, helper]) process.kill(pid, "SIGSTOP");
  // The network of a computer that sleeps is gone.
  world.dishonest.cut();
  await lost;
  await isAway(link);
  writeFileSync(file + ".go", "");
  for (const pid of [service.pid!, helper]) process.kill(pid, "SIGCONT");
  await isReady(link);
  await until(() => textIn(file).endsWith("ended\n"), "it ended");
  await until(() => !runs(helper), "the old helper ended");
  assert.equal(textIn(file), "began\nended\n");
  assert.notEqual(await parentOf(link), helper);
});

test("a computer that was removed is away, says so, and cannot come back", async (t) => {
  const home = homeOf();
  const { joined, saved, there, world } = await relayed(t, home);
  const link = follow(t, joined.way(saved.id));
  await isReady(link);
  world.ducky().remove(saved.id);
  await until(() => link.state().reason === "unpaired", "unpaired");
  assert.equal(link.state().kind, "away");
  await until(() => there.me.state().reason === "refused", "refused");
  const { length } = there.connections;
  there.me.again();
  await wait(300);
  assert.equal(there.connections.length, length);
  assert.equal(link.state().kind, "away");
});

test("a relay that changes a message ends the connection, and the command never runs", async (t) => {
  const home = homeOf();
  const { joined, saved, world } = await relayed(t, home);
  const link = follow(t, joined.way(saved.id));
  await isReady(link);
  let changes = 0;
  world.dishonest.change = ({ side, toward, data }) => {
    // Only what Ducky says to the computer, and nothing of the next connection.
    if (side !== "call" || toward !== "client" || data.length < 100 || changes)
      return [data];
    changes++;
    data[data.length - 20] ^= 1;
    return [data];
  };
  const file = join(home, "work");
  writeFileSync(file + ".go", "");
  await assert.rejects(start(link, file), ComputerAway);
  assert.equal(changes, 1);
  await isReady(link);
  assert.equal((await link.run({ argv: ["echo", "yes"] })).stdout, "yes\n");
  assert.equal(textIn(file), "");
});

test("a computer that is turned off ends its command, and gets no question after that", async (t) => {
  const home = homeOf();
  const { joined, saved, served, starts, world } = await relayed(t, home);
  const link = follow(t, joined.way(saved.id));
  await isReady(link);
  const file = join(home, "work");
  void start(link, file).catch(() => {});
  await until(() => textIn(file) === "began\n", "it began");
  link.close();
  // It calls again, and stays without a helper.
  await until(() => served.length === 2, "it called again");
  writeFileSync(file + ".go", "");
  await until(() => textIn(file).endsWith("ended\n"), "it ended");
  await wait(300);
  assert.equal(textIn(file), "began\nended\n");
  assert.equal(starts(), 1);
  assert.equal(world.ducky().look().pairings[0].isHere, true);
  // Once it is on again, the same connection serves it.
  const again = follow(t, joined.way(saved.id));
  await isReady(again);
  assert.equal(starts(), 2);
});
