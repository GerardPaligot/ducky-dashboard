import "../../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { terminal } from "../../command/flow.fixture.ts";
import { versionHeader } from "../../shared/command-version.ts";
import { callerHeader, forOwner } from "../../shared/caller.ts";
import { start } from "../access.fixture.ts";
import { world } from "../workflows.fixture.ts";

const isOfSetup = ({ path }: { path: string }) =>
  path.startsWith("/api/setup/") || path === "/api/devices/notifications";

test("A paired device and another origin can use no route of the setup", async (t) => {
  const { send, token, pair, routes } = await start(t);
  const headers = { ...token, ...(await pair()) };
  const own = routes.filter(isOfSetup);
  assert.ok(own.length);
  for (const route of own) {
    const { status, error } = await send("device", route, headers);
    assert.deepEqual(
      [status, error],
      [
        403,
        route.path.startsWith("/api/setup/")
          ? "Use the command on your Mac."
          : "Manage devices on your Mac.",
      ],
      route.path,
    );
    const elsewhere = { ...token, origin: "https://other.example.com" };
    assert.equal((await send("mac", route, elsewhere)).status, 403, route.path);
  }
});

test("A bot can read nothing of the setup", async (t) => {
  const w = await world(t);
  const { requestId } = await w.launch();
  const agents = [{ tool: "paseo", id: w.agent(requestId) }];
  const bot = terminal(w, { signs: async () => ({ agents, unclear: false }) });
  for (const args of [["settings"], ["project"], ["bot"], ["setup", "export"]])
    await assert.rejects(bot.ducky(...args), { message: forOwner });
});

test("The command never gets the key of a device from its address", async (t) => {
  const { send, token } = await start(t);
  const key = { method: "POST", path: "/api/devices/key" } as const;
  const command = { [versionHeader]: "test", [callerHeader]: "none" };
  assert.equal((await send("command", key, command)).status, 403);
  assert.equal((await send("mac", key, token)).status, 200);
});
