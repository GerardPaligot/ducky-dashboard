import "../../testing/setup.ts";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:http";
import { type AddressInfo } from "node:net";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { createDucky } from "../../server/server.ts";
import { fakeServices } from "../../server/services.fixture.ts";
import { folder } from "../../testing/folder.ts";
import { beside, openDoors } from "../doors.ts";

// The command in a process of its own, with the port and the socket of a test.
function dashboard(t: TestContext, port: number, socket: string) {
  const command = spawn(
    process.execPath,
    ["--import", "tsx", "command/alone.fixture.ts", "dashboard"],
    {
      env: {
        ...{ PATH: process.env.PATH, HOME: folder("h") },
        ...{ DUCKY_PORT: String(port), DUCKY_SOCKET: socket },
      },
    },
  );
  t.after(() => command.kill());
  return command;
}

async function listener() {
  const server = createServer().listen(0, "127.0.0.1");
  await once(server, "listening");
  return { server, port: (server.address() as AddressInfo).port };
}

test("ducky dashboard stays open, and passes what the page asks to its own Ducky", async (t) => {
  const doors = beside(join(folder("d"), "any"));
  const ducky = createDucky(fakeServices, {});
  t.after(ducky.close);
  await openDoors(doors, ducky);
  const { port, server } = await listener();
  server.close();
  const command = dashboard(t, port, doors.command);
  const [said] = await once(command.stdout, "data");
  const address = "http://127.0.0.1:" + port;
  assert.equal(String(said), `Ducky is running at ${address}\n`);
  // No other program starts for a request, and the command goes on after it.
  for (let i = 0; i < 2; i++)
    assert.equal((await fetch(address + "/api/page/known")).status, 200);
  assert.equal(command.exitCode, null);
  command.kill();
  await once(command, "close");
  await assert.rejects(fetch(address));
});

test("ducky dashboard ends with a sentence when its port is taken", async (t) => {
  const { port, server } = await listener();
  t.after(() => server.close());
  const command = dashboard(t, port, join(folder("d"), "command.sock"));
  let error = "";
  command.stderr.on("data", (part) => (error += part));
  const [code] = await once(command, "close");
  assert.deepEqual(
    [code, error],
    [1, `The dashboard cannot use the port ${port}. Another program has it.\n`],
  );
});
