import "../../testing/setup.ts";
import { folder } from "../../testing/folder.ts";
import { checkout } from "../fixture.ts";
import { fakeServices, usualTools } from "../services.fixture.ts";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { request, type Server } from "node:http";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { type PR } from "../../shared/schema/pulls.ts";
import { type Message } from "../push.ts";
import { createDucky } from "../server.ts";
import { type Services } from "../services.ts";
import { linkProject } from "../whole-page.fixture.ts";
import { openDevices } from "./devices.ts";

const publicOrigin = "https://ducky.example.com";
const phone = "Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X)";

async function listen(t: TestContext, server: Server) {
  server.listen(0, "127.0.0.1");
  t.after(() => server.close());
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address === "object");
  return address.port;
}

const page = "/api/projects/abc";

// Only a task at work or an open project has a pull request.
function withProject(pr: () => PR) {
  const dbPath = join(folder("devices"), "db");
  linkProject(dbPath);
  const read = async () => {
    const readAt = new Date().toISOString();
    const code = new Map([["example/app", { readAt }]]);
    const states = { tasks: new Map(), code };
    return { tasks: [], prs: [{ ...pr(), mine: true }], errors: {}, states };
  };
  const reads = { readProjectSources: read, readSources: read };
  return { dbPath, reads };
}

// fetch cannot set Host, which is what the public listener checks.
async function send(
  port: number,
  method: string,
  path: string,
  headers: Record<string, string>,
  body?: unknown,
) {
  const call = request({ port, host: "127.0.0.1", method, path, headers });
  call.end(body === undefined ? undefined : JSON.stringify(body));
  const [response] = await once(call, "response");
  let text = "";
  for await (const part of response) text += part;
  return {
    status: response.statusCode as number,
    cookie: response.headers["set-cookie"]?.[0] as string | undefined,
    json: () => JSON.parse(text),
  };
}

async function start(
  t: TestContext,
  origin = publicOrigin,
  dbPath?: string,
  more: Partial<Services> = {},
) {
  const { local, remote, observe } = createDucky(
    {
      ...fakeServices,
      dbPath,
      orchestrators: [],
      async readOpenPR() {
        return undefined;
      },
      async readTaskDetail(id) {
        return { id, title: "Task", url: "" };
      },
      async readTaskPRs() {
        return { prs: [], partial: false };
      },
      checkTasks: async ({ tasks }) => (tasks.id ? { name: "Input" } : {}),
      searchTasks: async () => [],
      async readProjectSources() {
        return { tasks: [], prs: [], errors: {} };
      },
      async readSources() {
        return { tasks: [], prs: [], errors: {} };
      },
      ...more,
    },
    origin,
  );
  const localPort = await listen(t, local);
  const localHost = "127.0.0.1:" + localPort;
  const get = (path: string) =>
    send(localPort, "GET", path, { host: localHost });
  const { csrf } = (await get("/api/snapshot")).json();
  const mac = {
    get,
    post: (path: string, body: unknown = {}, token = csrf) =>
      send(
        localPort,
        "POST",
        path,
        {
          host: localHost,
          origin: "http://" + localHost,
          "content-type": "application/json",
          "x-ducky-token": token,
        },
        body,
      ),
  };
  assert.equal(!!remote, !!origin);
  const port = remote ? await listen(t, remote) : 0;
  const { host } = new URL(publicOrigin);
  const device = {
    get: (path: string, headers = {}) =>
      send(port, "GET", path, { host, ...headers }),
    post: (path: string, body: unknown, headers = {}) =>
      send(
        port,
        "POST",
        path,
        {
          host,
          origin: publicOrigin,
          "content-type": "application/json",
          "user-agent": phone,
          ...headers,
        },
        body,
      ),
  };
  return { mac, device, csrf, observe };
}

const cookieOf = (header?: string) => {
  assert.ok(header);
  return header.split(";")[0];
};

test("A device pairs once, then keeps access until the Mac removes it", async (t) => {
  const dbPath = join(folder("devices"), "db");
  const { mac, device, csrf } = await start(t, publicOrigin, dbPath);
  assert.equal((await device.get("/api/snapshot")).status, 401);
  const { key } = (await mac.post("/api/devices/key")).json();
  assert.match(key, /^[0-9A-Z]{5}-[0-9A-Z]{5}$/);

  const paired = await device.post("/api/pair", {
    key: " " + key.toLowerCase().replace("-", " "),
  });
  assert.equal(paired.status, 200);
  for (const attribute of ["Secure", "HttpOnly", "SameSite=Lax", "Path=/"])
    assert.ok(paired.cookie?.includes("; " + attribute));
  const cookie = cookieOf(paired.cookie);
  assert.match(cookie, /^__Host-ducky=/);

  const snapshot = await device.get("/api/snapshot", { cookie });
  assert.equal(snapshot.status, 200);
  assert.equal(cookieOf(snapshot.cookie), cookie);
  assert.equal((await device.post("/api/pair", { key })).status, 403);

  const reach = (headers: Record<string, string>) =>
    device
      .post("/api/action", {}, { "x-ducky-token": csrf, ...headers })
      .then((r) => r.status);
  assert.equal(await reach({}), 401);
  assert.equal(await reach({ cookie }), 400);
  assert.equal(await reach({ cookie, "x-ducky-token": "wrong" }), 403);
  assert.equal(await reach({ cookie, origin: "https://evil.example" }), 403);

  const pause = (headers: Record<string, string>) =>
    device
      .post("/api/plans", { type: "pause", paused: true }, headers)
      .then((r) => r.status);
  assert.equal(await pause({ "x-ducky-token": csrf }), 401);
  assert.equal(await pause({ cookie }), 403);
  assert.equal(await pause({ cookie, "x-ducky-token": csrf }), 200);

  const settings = (await mac.get("/api/devices")).json();
  assert.equal(settings.origin, publicOrigin);
  assert.deepEqual(
    settings.devices.map((d: { name: string }) => d.name),
    ["iPhone"],
  );
  assert.ok(!JSON.stringify(settings).includes("tokenHash"));
  const stored = readFileSync(dbPath, "latin1");
  assert.ok(!stored.includes(cookie.split("=")[1]));

  const { id } = settings.devices[0];
  assert.equal((await mac.post("/api/devices/remove", { id })).status, 200);
  assert.equal((await device.get("/api/snapshot", { cookie })).status, 401);
});

test("Only a paired device can save the default account of a project", async (t) => {
  const root = checkout;
  const { mac, device, csrf } = await start(t, publicOrigin, undefined, {
    orchestrators: [
      {
        id: "paseo",
        glance: async () => [],
        inventory: async () => ({
          projects: [{ root, name: "App", handle: "app", git: false }],
          workspaces: [],
          agents: [],
          busy: [],
        }),
        tools: usualTools,
        accounts: async () => [{ id: "claude", name: "Work", usable: true }],
        models: async () => [],
        createWorkspace: () => Promise.reject(),
        launch: () => Promise.reject(),
        launchIn: () => Promise.reject(),
        send: () => Promise.reject(),
        rename: () => Promise.reject(),
        answer: () => Promise.reject(),
        completed: () => Promise.reject(),
        worktrees: async () => [],
        removeWorktree: () => Promise.reject(),
      },
    ],
  });
  await mac.post("/api/projects", { sourceId: root });
  const { key } = (await mac.post("/api/devices/key")).json();
  const value = {
    sourceId: root,
    orchestrator: "paseo",
    provider: "claude",
    account: "claude",
  };
  const token = { "x-ducky-token": csrf };
  const save = (headers = {}) =>
    device.post("/api/accounts", value, { ...token, ...headers });
  const read =
    "/api/accounts?" +
    new URLSearchParams({
      orchestrator: "paseo",
      provider: "claude",
      project: root,
    });
  assert.equal((await save()).status, 401);
  assert.equal((await device.get(read)).status, 401);
  assert.equal((await mac.get(read)).json().preferred, undefined);
  const cookie = cookieOf((await device.post("/api/pair", { key })).cookie);
  assert.equal((await save({ cookie })).status, 200);
  assert.equal((await mac.get(read)).json().preferred, "claude");
});

test("Only a paired device can hide that a pull request is quiet", async (t) => {
  const url = "https://github.com/example/app/pull/7";
  const updatedAt = "2026-01-01T00:00:00Z";
  const pr: PR = {
    ...{ number: 7, title: "Fix", url, branch: "fix", updatedAt },
    review: "pending",
    mine: true,
  };
  const { dbPath, reads } = withProject(() => pr);
  const { mac, device, csrf } = await start(t, publicOrigin, dbPath, reads);
  const token = { "x-ducky-token": csrf };
  const hide = (headers: Record<string, string>) =>
    device
      .post("/api/quiet", { url, updatedAt }, headers)
      .then((r) => r.status);
  const hidden = async () =>
    (await mac.get(page + "?now")).json().prs[0].quietHidden;
  const { key } = (await mac.post("/api/devices/key")).json();
  const cookie = cookieOf((await device.post("/api/pair", { key })).cookie);
  assert.equal(await hide(token), 401);
  assert.equal(await hide({ cookie }), 403);
  assert.equal(await hidden(), false);
  assert.equal(await hide({ ...token, cookie }), 200);
  assert.equal(await hidden(), true);
});

test("Pairing survives a restart", async (t) => {
  const dbPath = join(folder("devices"), "db");
  const first = await start(t, publicOrigin, dbPath);
  const { key } = (await first.mac.post("/api/devices/key")).json();
  const cookie = cookieOf(
    (await first.device.post("/api/pair", { key })).cookie,
  );
  const second = await start(t, publicOrigin, dbPath);
  assert.equal(
    (await second.device.get("/api/snapshot", { cookie })).status,
    200,
  );
});

test("Only the Mac can create keys, and only the latest unexpired one works", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const { mac, device, csrf } = await start(t);
  const offer = async () =>
    (await mac.post("/api/devices/key")).json().key as string;
  const pair = async (key: string) =>
    (await device.post("/api/pair", { key })).status;

  assert.equal(await pair(""), 403);
  const replaced = await offer();
  const expired = await offer();
  assert.equal(await pair(replaced), 403);
  t.mock.timers.tick(10 * 60 * 1000);
  assert.equal(await pair(expired), 403);

  const paired = await device.post("/api/pair", { key: await offer() });
  const cookie = cookieOf(paired.cookie);
  const headers = { cookie, "x-ducky-token": csrf };
  for (const path of ["/api/devices/key", "/api/devices/remove"])
    assert.equal((await device.post(path, {}, headers)).status, 403);
  assert.equal((await device.get("/api/devices", { cookie })).status, 403);
  assert.equal((await mac.post("/api/devices/key", {}, "wrong")).status, 403);
  assert.notEqual((await mac.post("/api/pair", { key: "x" })).status, 200);
});

test("Each listener accepts only its own address", async (t) => {
  const { mac, device } = await start(t);
  assert.equal(
    (await device.get("/api/snapshot", { host: "127.0.0.1:4179" })).status,
    403,
  );
  assert.equal(
    (await device.post("/api/pair", {}, { origin: "https://evil.example" }))
      .status,
    403,
  );
  assert.equal((await mac.get("/api/pair")).status, 404);
});

test("Remote access stays off without a public address", async (t) => {
  const { mac } = await start(t, "");
  assert.deepEqual((await mac.get("/api/devices")).json().devices, []);
  assert.equal((await mac.post("/api/devices/key")).status, 409);
});

const browser = {
  endpoint: "https://web.push.apple.com/abc",
  keys: { p256dh: "B".repeat(87), auth: "a".repeat(22) },
};
const choices = { agents: true, prs: true, titles: false };

async function watched(t: TestContext) {
  const sent: Message[] = [];
  let answer: () => boolean = () => true;
  let ci: PR["ci"] = "pending";
  const { dbPath, reads } = withProject(() => ({
    ...{ number: 7, title: "Private title", branch: "fix", ci },
    url: "https://github.com/example/app/pull/7",
    review: "pending",
  }));
  const started = await start(t, publicOrigin, dbPath, {
    ...reads,
    async sendPush(_, message, keys, subject) {
      assert.equal(subject, publicOrigin);
      assert.ok(keys.privateKey);
      if (!answer()) return false;
      sent.push(message);
      return true;
    },
  });
  const pair = async () => {
    const { key } = (await started.mac.post("/api/devices/key")).json();
    const paired = await started.device.post("/api/pair", { key });
    return {
      cookie: cookieOf(paired.cookie),
      "x-ducky-token": started.csrf as string,
    };
  };
  // CI fails between two refreshes.
  const look = async () => {
    await started.mac.get(page + "?now");
    await started.observe();
  };
  const fail = async () => {
    ci = "pending";
    await look();
    ci = "failed";
    await look();
  };
  return {
    ...started,
    sent,
    pair,
    fail,
    answer: (value: () => boolean) => (answer = value),
  };
}

test("A paired device is told what changed until it is turned off or removed", async (t) => {
  const { mac, device, pair, fail, sent } = await watched(t);
  const headers = await pair();
  const path = "/api/notifications";
  const before = (await device.get(path, headers)).json();
  assert.equal(before.choices, undefined);
  assert.match(before.key, /^[\w-]{80,}$/);
  assert.ok(!JSON.stringify(before).includes("privateKey"));

  const turnOn = () =>
    device.post(path, { subscription: browser, choices }, headers);
  assert.equal((await turnOn()).status, 200);
  const first = sent.pop();
  assert.equal(first?.title, "Notifications are on");
  // A tap on it opens the page with the choices.
  assert.equal(first?.path, "/#devices");
  assert.deepEqual((await device.get(path, headers)).json(), {
    key: before.key,
    choices: { ...choices, remind: true },
  });
  await turnOn();
  assert.equal(sent.length, 0);

  await fail();
  assert.deepEqual(sent.splice(0), [
    {
      title: "CI failed · PR #7",
      body: "Open Ducky to see it.",
      path: "/#open/example%2Fapp%237",
    },
  ]);
  const { activity } = (await mac.get("/api/snapshot")).json();
  assert.deepEqual(
    activity.map((a: { kind: string; title: string }) => [a.kind, a.title]),
    [["pr-failed", "Private title"]],
  );

  assert.equal((await device.post(path, null, headers)).status, 200);
  await fail();
  assert.equal(sent.length, 0);

  await turnOn();
  sent.length = 0;
  const { devices } = (await mac.get("/api/devices")).json();
  await mac.post("/api/devices/remove", { id: devices[0].id });
  await fail();
  assert.equal(sent.length, 0);
});

test("A subscription that the browser dropped is forgotten", async (t) => {
  const { device, pair, fail, answer } = await watched(t);
  const headers = await pair();
  const body = { subscription: browser, choices };
  await device.post("/api/notifications", body, headers);
  answer(() => false);
  await fail();
  const settings = await device.get("/api/notifications", headers);
  assert.equal(settings.json().choices, undefined);
  assert.equal(
    (await device.post("/api/notifications", body, headers)).status,
    502,
  );
});

test("Notifications go only to browser services, for paired devices", async (t) => {
  const { mac, device, pair, sent } = await watched(t);
  const headers = await pair();
  const post = (endpoint: string, extra = headers as Record<string, string>) =>
    device
      .post(
        "/api/notifications",
        { subscription: { ...browser, endpoint }, choices },
        extra,
      )
      .then((r) => r.status);
  for (const endpoint of [
    "http://web.push.apple.com/a",
    "https://127.0.0.1/a",
    "https://evil.example/a",
    "https://web.push.apple.com.evil.example/a",
    "https://fcm.googleapis.com:8443/a",
    "https://user@evil.example/fcm.googleapis.com",
  ])
    assert.equal(await post(endpoint), 400, endpoint);
  assert.equal(await post(browser.endpoint, {}), 401);
  assert.equal(
    await post(browser.endpoint, { ...headers, "x-ducky-token": "wrong" }),
    403,
  );
  assert.equal(sent.length, 0);
  assert.equal((await mac.get("/api/notifications")).status, 404);
});

test("A paired device can update Ducky, and nobody else on that address", async (t) => {
  const asked: unknown[] = [];
  const commit = "a".repeat(40);
  const { mac, device, csrf } = await start(t, publicOrigin, undefined, {
    updates: {
      status: async () => ({ live: { commit }, sending: 0 }),
      lastRun: () => undefined,
      usual: "example/ducky",
      hold: () => () => undefined,
      follow: async () => undefined,
      begin: async (request) => void asked.push(request),
    },
  });
  const body = { type: "update", commit };
  const token = { "x-ducky-token": csrf };
  assert.equal((await device.get("/api/update")).status, 401);
  assert.equal((await device.post("/api/update", body, token)).status, 401);
  assert.deepEqual(asked, []);
  const { key } = (await mac.post("/api/devices/key")).json();
  const cookie = cookieOf((await device.post("/api/pair", { key })).cookie);
  assert.equal((await device.get("/api/update", { cookie })).status, 200);
  assert.equal(
    (await device.post("/api/update", body, { cookie })).status,
    403,
  );
  const headers = { ...token, cookie };
  assert.equal((await device.post("/api/update", body, headers)).status, 200);
  assert.deepEqual(asked, [body]);
});

test("A paired device can see, keep and remove worktrees, until its access is removed", async (t) => {
  const { mac, device, csrf } = await start(t);
  const { key } = (await mac.post("/api/devices/key")).json();
  const cookie = cookieOf((await device.post("/api/pair", { key })).cookie);
  assert.equal((await device.get("/api/worktrees")).status, 401);
  const list = await device.get("/api/worktrees", { cookie });
  assert.equal(list.status, 200);
  assert.deepEqual(list.json(), { worktrees: [], errors: [] });
  const request = {
    ...{ id: "/ducky-test/topic", title: "Topic", project: "App" },
    ...{ head: "a".repeat(40), group: "safe" },
  };
  const token = { "x-ducky-token": csrf };
  const paired = { ...token, cookie };
  const keep = async (headers: object) =>
    (
      await device.post(
        "/api/worktrees/keep",
        { id: request.id, kept: true },
        headers,
      )
    ).status;
  const remove = async (headers: object) =>
    (
      await device.post(
        "/api/worktrees/remove",
        { place: {}, worktrees: [request] },
        headers,
      )
    ).status;
  const lastRun = async () => (await mac.get("/api/worktrees/run")).json();
  assert.equal(await keep(token), 401);
  assert.equal(await remove(token), 401);
  assert.equal(await lastRun(), null);

  // It gets past the rules. This worktree does not exist.
  assert.equal(await keep(paired), 409);
  assert.equal(await remove(paired), 200);
  const run = await lastRun();
  assert.equal(run.results[0].worktree.id, request.id);
  const shown = await device.get("/api/worktrees/run", { cookie });
  assert.equal(shown.json().id, run.id);

  const { devices } = (await mac.get("/api/devices")).json();
  await mac.post("/api/devices/remove", { id: devices[0].id });
  assert.equal(await keep(paired), 401);
  assert.equal(await remove(paired), 401);
  // No other removal began.
  assert.equal((await lastRun()).id, run.id);
});

test("A device is reminded until it turns that off, and its stored choices never say it", () => {
  const path = join(folder("devices"), "db");
  const open = <T>(use: (devices: ReturnType<typeof openDevices>) => T) => {
    const devices = openDevices(path);
    try {
      return use(devices);
    } finally {
      devices.close();
    }
  };
  const subscribe = (remind?: boolean) =>
    open((d) =>
      d.subscribe("phone", browser, {
        ...choices,
        ...(remind !== undefined && { remind }),
      }),
    );
  const reminds = () => open((d) => d.subscriptions()[0].choices.remind);
  // As a release from before this choice saved it, and as an older page still sends it.
  subscribe();
  assert.equal(reminds(), true);
  subscribe(false);
  assert.equal(reminds(), false);
  subscribe();
  assert.equal(reminds(), false);
  const stored = new DatabaseSync(path);
  const row = stored.prepare("SELECT choices FROM subscriptions").get()!;
  stored.close();
  assert.deepEqual(JSON.parse(row.choices as string), choices);
  subscribe(true);
  assert.equal(reminds(), true);
  // A device that comes back after its removal is a new one.
  subscribe(false);
  open((d) => d.remove("phone"));
  subscribe();
  assert.equal(reminds(), true);
});
