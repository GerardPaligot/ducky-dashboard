import "../testing/setup.ts";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { once } from "node:events";
import {
  existsSync,
  lstatSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { type IncomingMessage, request } from "node:http";
import { type AddressInfo } from "node:net";
import { dirname, join } from "node:path";
import { duplexPair } from "node:stream";
import { test, type TestContext } from "node:test";
import { promisify } from "node:util";
import { folder } from "../testing/folder.ts";
import { linked, until } from "./computers/helper.fixture.ts";
import { openComputers } from "./computers/index.ts";
import { computersWith, linux, pretend } from "./computers/pretend.fixture.ts";
import { admit } from "./access.ts";
import { ok, type Route } from "./route.ts";
import { createContext } from "./context.ts";
import { createKeyCleaner } from "./keys-end.ts";
import { address, prompts } from "./keys-prompts.fixture.ts";
import { newKey, openKeyFiles } from "./keys.ts";
import { type Catalog, type Orchestrator } from "./orchestrators/index.ts";
import { NotStarted } from "./refusal.ts";
import { createDucky } from "./server.ts";
import { fakeServices } from "./services.fixture.ts";
import { openSettings } from "./storage/settings.ts";

// The keys of the agents on another computer.

const text = (key: string) => `-H "Authorization: Bearer ${key}"`;
const ready = async () => {};

function world(t: TestContext, more: Partial<Orchestrator> = {}) {
  const there = pretend();
  const computers = computersWith(there);
  t.after(() => computers.close());
  const got: string[] = [];
  const dbPath = join(folder("keys"), "ducky.sqlite");
  const files = openKeyFiles(dbPath, computers);
  const tool = files.guard({
    async send(_: unknown, prompt: string) {
      got.push(prompt);
      return {};
    },
    async launchIn(_: string, { prompt }: { prompt: string }) {
      got.push(prompt);
      return { agentId: "a" };
    },
    async launch(
      _: unknown,
      __: string,
      ___: string,
      { prompt }: { prompt: string },
    ) {
      got.push(prompt);
      return { agentId: "a", workspaceId: "w" };
    },
    ...more,
  } as unknown as Orchestrator);
  const agent = { id: there.computer + "_a" } as Parameters<
    Orchestrator["send"]
  >[0];
  const here = join(dbPath.replace(/\.sqlite$/, "-keys"), there.computer);
  const input = (prompt: string) => ({
    ...{ requestId: "r", provider: "codex", account: "codex", name: "Bot" },
    prompt,
  });
  return {
    ...{ agent, computers, dbPath, files, got, here, input, there, tool },
    far: () => readdirSync(there.path(there.there.keys)),
    near: () => (existsSync(here) ? readdirSync(here) : []),
    send: (key = newKey()) => tool.send(agent, text(key), ready),
  };
}

test("Each kind of key goes to a private file on the computer of the agent", async (t) => {
  const w = world(t);
  const { keys, socket } = w.there.there;
  for (const [kind, texts] of Object.entries(prompts))
    for (const [i, fill] of texts.entries()) {
      const key = newKey();
      const prompt = fill(key);
      const root = w.there.computer + ":/srv/app";
      const source = { root, name: "App", handle: "app" };
      const calls = [
        () => w.tool.send(w.agent, prompt, ready),
        () => w.tool.launchIn(root, w.input(prompt), ready),
        () => w.tool.launch(source, "main", "branch", w.input(prompt), ready),
      ];
      await calls[(i + kind.length) % 3]();
      const safe = w.got.at(-1)!;
      assert.ok(!safe.includes(key), kind);
      assert.ok(safe.includes("Ducky runs on another computer."), kind);
      // The address stays, and each command goes through the socket.
      assert.ok(safe.includes(address), kind);
      const back = safe.replace(
        /--unix-socket "([^"]+)" -H "@([^"]+)"/g,
        (_, at: string, path: string) => {
          assert.equal(at, socket);
          assert.equal(dirname(path), keys);
          assert.equal(lstatSync(w.there.path(path)).mode & 0o777, 0o600);
          const header = readFileSync(w.there.path(path), "utf8").trimEnd();
          return `-H "${header}"`;
        },
      );
      assert.ok(back.startsWith(prompt), kind);
    }
  // Each file has a twin on this Mac, which says what it is for.
  assert.deepEqual(w.far().sort(), w.near().sort());
});

test("Nothing starts when the key cannot reach the computer, and no file stays", async (t) => {
  const w = world(t);
  const { write } = w.there.link.disk;
  w.there.link.disk.write = async () => {
    throw Object.assign(Error("private"), { code: "ENOSPC" });
  };
  await assert.rejects(w.send(), {
    message:
      "Ducky could not keep the key of this agent in a private file on The Linux computer. Nothing was started or sent. Check that The Linux computer answers and has free disk space.",
  });
  assert.deepEqual([w.near(), w.far(), w.got], [[], [], []]);
  w.there.link.disk.write = write;
  const key = newKey();
  await assert.rejects(
    w.tool.send(w.agent, `${text(key)} and ${key}`, ready),
    /in a form that others could read/,
  );
  await assert.rejects(
    w.tool.send(w.agent, `-H 'Authorization: Bearer ${newKey()}'`, ready),
    /in a form that others could read/,
  );
  assert.deepEqual([w.near(), w.far(), w.got], [[], [], []]);
  w.there.become("away");
  await assert.rejects(w.send(), NotStarted);
  assert.deepEqual(w.got, []);
});

test("The files of a refused start go on both computers", async (t) => {
  const w = world(t, {
    async send() {
      throw new NotStarted("No.");
    },
  });
  await assert.rejects(w.send(), /No\./);
  assert.deepEqual([w.near(), w.far()], [[], []]);
});

test("A key that ended goes there first, and waits for a computer that is away", async (t) => {
  const w = world(t);
  await w.send();
  assert.equal(w.near().length, 1);
  const services = {
    ...fakeServices,
    ...{ computers: w.computers, dbPath: w.dbPath },
  };
  const ducky = createContext(services);
  t.after(() => ducky.close());
  const clean = createKeyCleaner();
  const listed = async () => assert.fail("Nothing needs a tool") as Catalog;
  w.there.become("away");
  await clean(ducky, listed);
  assert.deepEqual([w.near().length, w.far().length], [1, 1]);
  w.there.become("ready");
  // Nothing in Ducky accepts this key.
  await clean(ducky, listed);
  assert.deepEqual([w.near(), w.far()], [[], []]);
});

test("A computer that is back loses the files that have no twin", async (t) => {
  const w = world(t);
  await w.send();
  const { keys } = w.there.there;
  const stray = crypto.randomUUID() + ".header";
  const other = "notes.txt";
  for (const name of [stray, other])
    writeFileSync(w.there.path(join(keys, name)), "");
  const ducky = createContext({
    ...fakeServices,
    ...{ computers: w.computers, dbPath: w.dbPath },
  });
  t.after(() => ducky.close());
  w.there.become("away");
  w.there.become("ready");
  await until(() => !w.far().includes(stray), "the stray file goes");
  assert.deepEqual(w.far().sort(), [other, ...w.near()].sort());
});

test("A valid key opens its route there, and nothing else", async () => {
  const route = (path: string, only: "check" | "mac"): Route => ({
    ...{ method: "GET", path, answer: () => ok({}) },
    access: only === "mac" ? { only, refusal: "" } : { only },
  });
  const known = { runId: "run", requestId: "request" };
  const missing = () => undefined;
  const gate = {
    ...{ csrf: "token", findDevice: missing, findLead: missing },
    ...{ findLesson: missing, findCompass: missing, findGarden: missing },
    ...{ findBlock: missing, findChoice: missing, findTalk: missing },
    ...{ findDesignCheck: missing, findReview: missing, findFix: missing },
    ...{ findName: missing, findEnd: missing, findJudge: missing },
    findComparison: missing,
    findSplit: missing,
    findStarter: missing,
    findCheck: (key: string) => (key === "valid" ? known : undefined),
    routes: [route("/api/check", "check"), route("/api/computers", "mac")],
    agentsOnly: { address: "http://127.0.0.1:4000" },
    judge: async () => undefined,
  };
  const ask = async (url: string, key: string) => {
    const headers = { host: "127.0.0.1:4000", authorization: "Bearer " + key };
    const request = { method: "GET", url, headers, socket: {} };
    const found = await admit(request as unknown as IncomingMessage, gate);
    return "status" in found ? found.status : found.check;
  };
  assert.deepEqual(await ask("/api/check", "valid"), known);
  assert.equal(await ask("/api/check", "wrong"), 401);
  assert.equal(await ask("/api/computers", "valid"), 403);
  assert.equal(await ask("/", "valid"), 403);
});

async function served(t: TestContext, services = {}) {
  const ducky = createDucky({ ...fakeServices, ...services });
  ducky.local.listen(0, "127.0.0.1");
  t.after(() => ducky.local.close());
  await once(ducky.local, "listening");
  const { port } = ducky.local.address() as AddressInfo;
  return { ...ducky, host: "127.0.0.1:" + port };
}

test("An agent there reaches only what a key opens", async (t) => {
  const there = pretend();
  const { host, routes } = await served(t, { computers: computersWith(there) });
  const page = await fetch(`http://${host}/api/snapshot`);
  const { csrf } = (await page.json()) as { csrf: string };
  const ask = async (
    method: string,
    path: string,
    headers: Record<string, string> = {},
  ) => {
    const [far, near] = duplexPair();
    there.connect(near);
    const sent = request({
      ...{ method, path, createConnection: () => far as never },
      headers: { host, "content-type": "application/json", ...headers },
    });
    sent.end(method === "POST" ? "{}" : undefined);
    const [response] = await once(sent, "response");
    response.resume();
    await once(response, "end");
    far.destroy();
    return response.statusCode as number;
  };
  const withKey = (path: string) =>
    /^\/api\/(branch|lead|check|compass\/agent|design-check|garden\/agent|lesson|blocked|own-bots\/agent|talk|review|review-choice|fixes|end|judge|comparison|split)(\/|$)/.test(
      path,
    );
  let opened = 0;
  for (const { method, path } of routes) {
    const at = path.replace(":id", crypto.randomUUID()).replace(/:\w+/, "1");
    // Without a valid key, a route of a key says so. The others say nothing at all.
    const expected = withKey(path) ? 401 : 403;
    if (expected === 401) opened++;
    const tries: Record<string, string>[] = [
      {},
      { "x-ducky-token": csrf },
      { cookie: "__Host-ducky=token", authorization: "Bearer wrong" },
    ];
    for (const more of tries)
      assert.equal(await ask(method, at, more), expected, method + " " + path);
    const origin = { origin: "http://" + host, "x-ducky-token": csrf };
    assert.equal(await ask(method, at, origin), 403, path);
    assert.equal(await ask("DELETE", at), 403, path);
  }
  assert.ok(opened > 10);
  assert.equal(await ask("GET", "/"), 403);
  assert.equal(await ask("GET", "/index.html"), 403);
  assert.equal(await ask("GET", "/api/end", { host: "ducky.test" }), 403);
});

test("The commands of an agent reach Ducky through the helper", async (t) => {
  const settings = openSettings();
  let link: Awaited<ReturnType<typeof linked>>["link"] | undefined;
  const events: { connected?: (stream: never) => void } = {};
  ({ link } = await linked(t, {
    connected: (stream: never) => events.connected!(stream),
  }));
  const computers = openComputers(settings, (_, given) => {
    events.connected = given.connected;
    return link!;
  });
  const dbPath = join(folder("socket"), "ducky.sqlite");
  const { host } = await served(t, { computers, dbPath });
  computers.change(() => [linux]);
  const { socket } = link.there()!;
  // The system refuses the long path of a test, but not its name in its folder.
  const curl = async (path: string, key: string) => {
    const file = join(dirname(socket), "key.header");
    writeFileSync(file, `Authorization: Bearer ${key}\n`);
    const { stdout } = await promisify(execFile)(
      "curl",
      [
        ...["-sS", "-w", " %{http_code}", "--unix-socket", "ducky.sock"],
        ...["-H", "@" + file, `http://${host}${path}`],
      ],
      { cwd: dirname(socket) },
    );
    return stdout;
  };
  assert.match(await curl("/api/snapshot", "wrong"), / 403$/);
  assert.match(await curl("/api/check", "wrong"), /stop here.* 401$/);
});
