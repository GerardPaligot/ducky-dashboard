import "../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { folder } from "../testing/folder.ts";
import { answering } from "./socket.fixture.ts";
import { Failed, noDatabase, openService, where, type Env } from "./service.ts";

// Short, because a long path gets another one.
const HOME = "/owner";
const own = HOME + "/.ducky/projects.sqlite-door/command.sock";
const port = { DUCKY_PORT: "4000" };
const address = { DUCKY_ADDRESS: "http://127.0.0.1:4001" };

test("The command finds the socket of its own Ducky, or asks for its database", () => {
  const socket = (env: Env) => where({ HOME, ...env }).socket;
  const given = { DUCKY_SOCKET: "/door/command.sock" };
  for (const [env, found] of [
    [{}, own],
    [{ DUCKY_DB: "", DUCKY_PORT: "", DUCKY_ADDRESS: "" }, own],
    [{ DUCKY_DB: "~/a/b.sqlite" }, HOME + "/a/b.sqlite-door/command.sock"],
    [{ DUCKY_DB: "/a/b.sqlite", ...port }, "/a/b.sqlite-door/command.sock"],
    [{ ...given, ...address, DUCKY_DB: "/a/b.sqlite" }, given.DUCKY_SOCKET],
    [{ ...given, ...port }, given.DUCKY_SOCKET],
  ] as const)
    assert.equal(socket(env), found, JSON.stringify(env));
  for (const env of [port, address, { ...port, ...address, DUCKY_DB: "" }])
    assert.throws(
      () => socket(env),
      (error) =>
        error instanceof Failed &&
        error.code === 2 &&
        error.message === noDatabase,
    );
});

test("The address is the one of a variable, or else the one that Ducky says", async (t) => {
  const env = await answering(t, (_, res) =>
    res
      .setHeader("X-Ducky-Address", "http://127.0.0.1:4555")
      .setHeader("Content-Type", "application/json")
      .end("{}"),
  );
  const service = (more: Env) =>
    openService(
      { DUCKY_SOCKET: env.DUCKY_SOCKET, HOME: folder("home"), ...more },
      { action: "status", signs: async () => ({ agents: [], unclear: false }) },
    );
  for (const [more, before, after] of [
    [{}, "http://127.0.0.1:4179", "http://127.0.0.1:4555"],
    [port, "http://127.0.0.1:4000", "http://127.0.0.1:4000"],
    [{ ...port, ...address }, address.DUCKY_ADDRESS, address.DUCKY_ADDRESS],
  ] as const) {
    const asked = service(more);
    assert.equal(asked.address, before);
    await asked.ask("/api/status");
    assert.equal(asked.address, after);
  }
});
