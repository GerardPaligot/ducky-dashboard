import "../testing/setup.ts";
import assert from "node:assert/strict";
import { mkdirSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer, request } from "node:http";
import { join } from "node:path";
import { once } from "node:events";
import { test, type TestContext } from "node:test";
import { folder, temporary } from "../testing/folder.ts";
import { beside, doorsOf, inUse, isOwn, openDoors } from "./doors.ts";

// Short, because a socket cannot have a long path.
const doorsHere = () => beside(join(folder("d"), "x-door", "any"));

const servers = (says: string) => ({
  command: createServer((_, res) => res.end(says + " command")),
  dashboard: createServer((_, res) => res.end(says + " dashboard")),
});

async function open(t: TestContext, doors = doorsHere(), says = "first") {
  const both = servers(says);
  t.after(() => Object.values(both).forEach((server) => server.close()));
  await openDoors(doors, both);
  return doors;
}

async function ask(socketPath: string) {
  const sent = request({ socketPath, agent: false }).end();
  const [response] = await once(sent, "response");
  let text = "";
  for await (const part of response) text += part;
  return text;
}

test("The sockets are beside the database, and a long path gets a short one", () => {
  assert.deepEqual(doorsOf("/data/a.sqlite"), {
    command: "/data/a.sqlite-door/command.sock",
    dashboard: "/data/a.sqlite-door/dashboard.sock",
  });
  assert.equal(
    doorsOf(undefined, "/h").command,
    "/h/.ducky/projects.sqlite-door/command.sock",
  );
  assert.equal(doorsOf("~/b", "/h").command, "/h/b-door/command.sock");
  // The path of the longest name of a socket has 100 bytes at most.
  const rest = "-door/dashboard.sock".length;
  const at = (bytes: number) => "/" + "é".repeat((bytes - rest - 1) / 2);
  assert.equal(doorsOf(at(99)).command, at(99) + "-door/command.sock");
  const long = doorsOf(at(101)).command;
  const name = long.slice(temporary.length);
  assert.ok(long.startsWith(temporary));
  assert.match(name, /^\/ducky-[0-9a-f]{16}\/command\.sock$/);
  assert.notEqual(doorsOf(at(103)).command, long);
});

test("Only this account opens the sockets, and each one has its server", async (t) => {
  const doors = await open(t);
  assert.equal(statSync(join(doors.command, "..")).mode & 0o777, 0o700);
  for (const path of Object.values(doors))
    assert.equal(statSync(path).mode & 0o777, 0o600);
  assert.equal(await ask(doors.command), "first command");
  assert.equal(await ask(doors.dashboard), "first dashboard");
  assert.ok(isOwn(doors.command));
});

test("A second service stops, and the file of one that is gone does not", async (t) => {
  const doors = await open(t);
  await assert.rejects(open(t, doors, "second"), { message: inUse });
  assert.equal(await ask(doors.command), "first command");

  const left = doorsHere();
  mkdirSync(join(left.command, ".."));
  for (const path of Object.values(left)) writeFileSync(path, "");
  await open(t, left, "new");
  assert.equal(await ask(left.dashboard), "new dashboard");
});

test("A link in the place of the folder is refused", async (t) => {
  const doors = doorsHere();
  symlinkSync(folder("other"), join(doors.command, ".."));
  await assert.rejects(open(t, doors));
  assert.equal(isOwn(doors.command), false);
});
