import "../../testing/setup.ts";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer, connect, type AddressInfo, type Socket } from "node:net";
import { test, type TestContext } from "node:test";
import { createAccount, isInList, isInTable, type Look } from "./account.ts";

// It asks the system itself, on Linux and on a Mac.
async function listening(t: TestContext) {
  const server = createServer().listen(0, "127.0.0.1");
  t.after(() => server.close());
  await once(server, "listening");
  const { port } = server.address() as AddressInfo;
  const next = async () => {
    const [socket] = (await once(server, "connection")) as [Socket];
    t.after(() => socket.destroy());
    return socket;
  };
  return { next, port };
}

test("A program of this account is accepted, also this one, and another account is not", async (t) => {
  const { next, port } = await listening(t);
  const same = next();
  const client = connect(port, "127.0.0.1");
  t.after(() => client.destroy());
  const socket = await same;
  assert.equal(await createAccount()(socket), true);
  const other = process.getuid!() + 1;
  assert.equal(await createAccount({ uid: other })(socket), false);

  const another = next();
  const child = spawn(process.execPath, [
    "-e",
    `require("net").connect(${port}, "127.0.0.1")`,
  ]);
  t.after(() => child.kill());
  assert.equal(await createAccount()(await another), true);
});

test("An end that the system does not know, and a look that fails, are refused", async (t) => {
  const { next, port } = await listening(t);
  const waiting = next();
  const client = connect(port, "127.0.0.1");
  t.after(() => client.destroy());
  const socket = await waiting;
  const unknown = {
    ...{ localPort: port, remotePort: 1 },
  } as Socket;
  assert.equal(await createAccount()(unknown), false);
  let asked = 0;
  const look: Look = async () => {
    asked++;
    throw Error("private");
  };
  const fails = createAccount({ look });
  assert.equal(await fails(socket), false);
  assert.equal(await fails(socket), false);
  // Once for each connection.
  assert.equal(asked, 1);
});

test("Only the other end of this connection counts", () => {
  const row = (from: string, to: string, uid: number) =>
    `   1: ${from} ${to} 01 00000000:00000000 00:00000000 00000000  ${uid}        0 1`;
  const [ours, theirs] = ["0100007F:1053", "0100007F:C350"];
  const ends = { ours: 4179, theirs: 50000 };
  assert.ok(isInTable(row(theirs, ours, 501), ends, 501));
  for (const wrong of [
    row(theirs, ours, 502),
    // The dashboard itself.
    row(ours, theirs, 501),
    row(theirs, "0100007F:1054", 501),
    "",
  ])
    assert.ok(!isInTable(wrong, ends, 501));
  const line = "n127.0.0.1:50000->127.0.0.1:4179";
  assert.ok(isInList(`p1\nf3\n${line}\n`, ends));
  for (const wrong of [
    "n127.0.0.1:4179->127.0.0.1:50000",
    line + "0",
    "n*:50000",
    "",
  ])
    assert.ok(!isInList(`p1\nf3\n${wrong}\n`, ends));
});
