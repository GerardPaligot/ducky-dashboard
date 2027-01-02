import "../testing/setup.ts";
import { fakeServices } from "./services.fixture.ts";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer, request, type Server } from "node:http";
import {
  instructionLimit,
  formatLimit,
  promptLimit,
  type ApprovedLaunch,
} from "../shared/schema/launch.ts";
import { callerHeader } from "../shared/caller.ts";
import { commandVersion, versionHeader } from "../shared/command-version.ts";
import { admit } from "./access.ts";
import { ok, type Route } from "./route.ts";
import { createDucky } from "./server.ts";

const publicOrigin = "https://ducky.example.com";
const { host: publicHost } = new URL(publicOrigin);

type Asked = Pick<Route, "method" | "path">;

const pairing = "/api/pair";
const isChange = (r: Asked) => r.method === "POST";
// They need a key instead of the page token. `leads.test.ts`, `verdicts.test.ts`,
// `lessons.test.ts`, `garden.test.ts`, `blocks.test.ts`, `approvals.test.ts`, `talks.test.ts`,
// `reviews.test.ts`, `reviewer-choices.test.ts`, `bug-tests-blind.test.ts` and
// `branches.test.ts` test them.
const needsKey = (r: Asked) =>
  /^\/api\/(branch|lead|check|compass\/agent|design-check|garden\/agent|lesson|blocked|own-bots\/agent|talk|review|review-choice|fixes|end|judge|comparison|split)(\/|$)/.test(
    r.path,
  );
const managesDevices = (r: Asked) => /^\/api\/devices(\/|$)/.test(r.path);
// These are about the device that asks, so this Mac has no such route.
const onlyDevices = [pairing, "/api/notifications"];
const name = (r: Asked) => r.method + " " + r.path;

// An address that the route accepts.
const sample = (path: string) =>
  path.replace(":id", crypto.randomUUID()).replace(/:\w+/, "123");

type Answer = { status: number; error?: string; cookie?: string };

async function start(t: TestContext) {
  const { local, remote, routes } = createDucky(
    {
      ...fakeServices,
      readSources: async () => ({ tasks: [], prs: [], errors: {} }),
    },
    publicOrigin,
  );
  const listen = async (server: Server) => {
    server.listen(0, "127.0.0.1");
    t.after(() => server.close());
    await once(server, "listening");
    const address = server.address();
    assert.ok(address && typeof address === "object");
    return address.port;
  };
  const ports = { mac: await listen(local), device: await listen(remote!) };
  const hosts = { mac: "127.0.0.1:" + ports.mac, device: publicHost };
  const origins = { mac: "http://" + hosts.mac, device: publicOrigin };
  const send = (
    from: "mac" | "device",
    { method, path }: Asked,
    headers: Record<string, string | undefined> = {},
    body = "{}",
  ) =>
    new Promise<Answer>((resolve, reject) => {
      const all = {
        host: hosts[from],
        ...(method === "POST" && {
          origin: origins[from],
          "content-type": "application/json",
        }),
        ...headers,
      };
      const sent = request({
        host: "127.0.0.1",
        port: ports[from],
        path: sample(path),
        method,
        headers: Object.fromEntries(
          Object.entries(all).filter(([, value]) => value !== undefined),
        ),
      });
      sent.on("error", reject);
      sent.on("response", async (response) => {
        let text = "";
        for await (const part of response) text += part;
        resolve({
          status: response.statusCode!,
          error: JSON.parse(text)?.error,
          cookie: response.headers["set-cookie"]?.[0].split(";")[0],
        });
      });
      sent.end(method === "POST" ? body : undefined);
    });
  const page = await fetch(origins.mac + "/api/snapshot");
  const token = { "x-ducky-token": (await page.json()).csrf as string };
  async function pair() {
    const offer = await fetch(origins.mac + "/api/devices/key", {
      method: "POST",
      headers: {
        origin: origins.mac,
        "content-type": "application/json",
        ...token,
      },
      body: "{}",
    });
    const { cookie } = await send(
      "device",
      { method: "POST", path: pairing },
      {},
      JSON.stringify({ key: (await offer.json()).key }),
    );
    assert.ok(cookie);
    return { cookie };
  }
  return { send, token, pair, routes };
}

const macOnly =
  /on your Mac\.$|^Only the page on the computer of Ducky can use these commands\.$/;
const noToken = "Refresh the dashboard and try again.";

test("A device that is not paired gets 401 from every route, except pairing", async (t) => {
  const { send, token, routes } = await start(t);
  for (const route of routes) {
    const { status } = await send("device", route, token);
    // The key is wrong.
    assert.equal(status, route.path === pairing ? 403 : 401, name(route));
    const forged = { ...token, cookie: "__Host-ducky=forged" };
    if (route.path !== pairing)
      assert.equal((await send("device", route, forged)).status, 401);
  }
});

test("Only the Mac manages devices", async (t) => {
  const { send, token, pair, routes } = await start(t);
  const headers = { ...token, ...(await pair()) };
  assert.ok(routes.some(managesDevices));
  for (const route of routes) {
    const { status, error } = await send("device", route, headers);
    assert.notEqual(status, 401, name(route));
    if (!managesDevices(route)) continue;
    assert.equal(status, 403, name(route));
    assert.match(error!, macOnly);
    const answer = await send("mac", route, token);
    assert.ok([200, 400].includes(answer.status), name(route));
  }
});

test("A paired device can resume a workflow", async (t) => {
  const { send, token, pair } = await start(t);
  const { status, error } = await send(
    "device",
    { method: "POST", path: "/api/workflows" },
    { ...token, ...(await pair()) },
    JSON.stringify({ type: "resume", id: crypto.randomUUID() }),
  );
  // It was asked for, and there is no such workflow.
  assert.equal(status, 404);
  assert.match(error!, /workflow is no longer available/);
});

test("Every change needs the page token, except pairing", async (t) => {
  const { send, token, pair, routes } = await start(t);
  const cookie = await pair();
  const changes = routes.filter(isChange);
  assert.ok(changes.length > 1);
  for (const route of changes) {
    if (needsKey(route)) continue;
    const wrong = { "x-ducky-token": "wrong" };
    const paired = await send("device", route, cookie);
    if (route.path === pairing) {
      assert.notEqual(paired.error, noToken);
      continue;
    }
    for (const { status, error } of [
      paired,
      await send("device", route, { ...cookie, ...wrong }),
      ...(onlyDevices.includes(route.path)
        ? []
        : [await send("mac", route), await send("mac", route, wrong)]),
    ]) {
      assert.equal(status, 403, name(route));
      if (!macOnly.test(error!)) assert.equal(error, noToken, name(route));
    }
    const allowed = onlyDevices.includes(route.path)
      ? await send("device", route, { ...cookie, ...token })
      : await send("mac", route, token);
    assert.notEqual(allowed.error, noToken, name(route));
  }
});

test("The command reaches only its own changes, and never one of the page", async (t) => {
  const { send, token, routes } = await start(t);
  const headers = {
    ...token,
    [versionHeader]: String(commandVersion),
    // No agent runs it.
    [callerHeader]: "none",
  };
  const reached = new Set<string>();
  for (const route of routes.filter(isChange)) {
    if (needsKey(route) || onlyDevices.includes(route.path)) continue;
    const { status, error } = await send("mac", route, headers);
    if (error !== "The command cannot use this address. Use ducky help.")
      reached.add(route.path);
    else assert.equal(status, 403, name(route));
  }
  assert.deepEqual([...reached].sort(), [
    ...["/api/actions", "/api/confirmations/confirm"],
    ...["/api/confirmations/propose", "/api/events", "/api/relay/link"],
  ]);
});

test("Every route checks the address and the origin, and every change its body", async (t) => {
  const { send, token, pair, routes } = await start(t);
  const headers = { ...token, ...(await pair()) };
  for (const route of routes) {
    if (needsKey(route)) continue;
    const from = onlyDevices.includes(route.path) ? "device" : "mac";
    const status = async (more: Record<string, string>, body?: string) =>
      (await send(from, route, { ...headers, ...more }, body)).status;
    const cross = { "sec-fetch-site": "cross-site", "sec-fetch-mode": "cors" };
    assert.equal(await status(cross), 403, name(route));
    assert.equal(await status({ host: "evil.example" }), 403, name(route));
    assert.equal(
      await status({ origin: "https://evil.example" }),
      403,
      name(route),
    );
    if (route.method !== "POST") continue;
    const { error } = await send(from, route, {
      ...headers,
      origin: undefined,
    });
    assert.equal(error, noToken, name(route));
    assert.equal(await status({ "content-type": "text/plain" }), 415);
    const longest = route.path === pairing ? 131_072 : 1_048_576;
    const quoted = (length: number) => '"' + "a".repeat(length - 2) + '"';
    assert.equal(await status({}, quoted(longest + 1)), 413, name(route));
    assert.notEqual(await status({}, quoted(longest)), 413, name(route));
    assert.equal(await status({}, "{"), 400);
  }
});

test("Each start can hold ten reviewers with the longest prompts and instructions", async (t) => {
  const { pair, send, token } = await start(t);
  const headers = { mac: token, device: { ...token, ...(await pair()) } };
  // A line break takes two characters in JSON.
  const prompt = "\n".repeat(promptLimit.project);
  const instructions = "\n".repeat(instructionLimit.project);
  const id = () => crypto.randomUUID();
  const projectId = id();
  const step = (): ApprovedLaunch => ({
    ...{ requestId: id(), projectId, taskId: "example/app#1" },
    ...{ orchestrator: "paseo", provider: "codex", account: "codex" },
    ...{ profile: "reviewer", bot: { id: id(), instructions } },
    ...{ instructions, prompt },
  });
  const { requestId: _, ...solving } = step();
  const request: ApprovedLaunch = {
    ...{ ...step(), profile: "auto" },
    workflow: {
      open: { requestId: id(), prompt },
      review: Array.from({ length: 10 }, step),
      fix: step(),
      conflicts: { ...solving, requestIds: [id(), id(), id()] },
    },
  };
  // The design adds its own prompt and format.
  const design = {
    ...{ ...step(), profile: "architect" },
    design: { kind: "write", format: "a".repeat(formatLimit) },
  };
  const condition = { type: "pr", number: 7 };
  const bodies = {
    launch: request,
    plans: { type: "create", request, condition },
    designs: {
      ...{ type: "start", request: design },
      build: { ...request, design: { kind: "follow" } },
    },
  };
  for (const [path, body] of Object.entries(bodies))
    for (const from of ["mac", "device"] as const) {
      const { status, error } = await send(
        from,
        { method: "POST", path: "/api/" + path },
        headers[from],
        JSON.stringify(body),
      );
      // Everything was read, and there is no such project.
      assert.equal(status, 404, `${path} ${from} ${error}`);
      assert.match(error!, /project is not linked/, path);
    }
});

test("This Mac and a paired device get the answers about the work, and a key does not", async (t) => {
  const { send, pair } = await start(t);
  const cookie = await pair();
  const key = { authorization: "Bearer " + "x".repeat(43) };
  for (const path of ["/api/needs", "/api/work", "/api/work/:task"]) {
    const asked = { method: "GET", path } as const;
    // This Ducky keeps nothing that it read, and says so.
    for (const { error, status } of [
      await send("mac", asked),
      await send("device", asked, cookie),
    ]) {
      assert.equal(status, 409, path);
      assert.match(error!, /^Ducky has not read anything yet/);
    }
    for (const from of ["mac", "device"] as const) {
      const refused = await send(from, asked, { ...cookie, ...key });
      assert.equal(refused.status, 403, `${path} ${from}`);
      assert.match(refused.error!, /^This key can only/);
    }
  }
});

test("A paired device can change a limit", async (t) => {
  const { send, token, pair } = await start(t);
  const { status } = await send(
    "device",
    { method: "POST", path: "/api/limits" },
    { ...token, ...(await pair()) },
    JSON.stringify({ type: "mac", running: "none" }),
  );
  assert.equal(status, 200);
});

test("Only these routes have rules of their own", async (t) => {
  const { routes } = await start(t);
  assert.deepEqual(
    Object.fromEntries(
      routes.flatMap((r) => (r.access ? [[name(r), r.access.only]] : [])),
    ),
    {
      "GET /api/blocked": "block",
      "POST /api/blocked": "block",
      "POST /api/branch": "name",
      "GET /api/command": "mac",
      "GET /api/check": "check",
      "POST /api/check": "check",
      "GET /api/check/screenshots/:id": "check",
      "GET /api/actions": "mac",
      "POST /api/actions": "mac",
      "POST /api/confirmations/confirm": "mac",
      "POST /api/confirmations/propose": "mac",
      "POST /api/computers": "mac",
      "POST /api/computers/check": "mac",
      "POST /api/computers/clone": "mac",
      "GET /api/design-check": "design",
      "POST /api/design-check": "design",
      "GET /api/devices": "mac",
      "POST /api/devices/key": "mac",
      "POST /api/devices/remove": "mac",
      "POST /api/events": "mac",
      "POST /api/end": "end",
      "GET /api/fixes": "fix",
      "POST /api/fixes": "fix",
      "GET /api/comparison": "compare",
      "POST /api/comparison": "compare",
      "GET /api/split": "split",
      "POST /api/split": "split",
      "GET /api/judge": "judge",
      "POST /api/judge": "judge",
      "GET /api/lead": "lead",
      "POST /api/lead": "lead",
      "GET /api/compass/agent": "compass",
      "POST /api/compass/agent": "compass",
      "GET /api/garden/agent": "garden",
      "POST /api/garden/agent": "garden",
      "POST /api/own-bots/agent": "starter",
      "GET /api/lesson": "lesson",
      "POST /api/lesson": "lesson",
      "GET /api/relay": "mac",
      "POST /api/relay": "mac",
      "POST /api/relay/link": "mac",
      "POST /api/relay/remove": "mac",
      "GET /api/review": "review",
      "POST /api/review": "review",
      "POST /api/review-choice": "choice",
      "GET /api/talk": "talk",
      "GET /api/talk/answers/:agent": "talk",
      "POST /api/talk": "talk",
      "POST /api/stand-ins": "mac",
      "GET /api/task-commands": "mac",
      "POST /api/task-commands": "mac",
      "POST /api/task-commands/try": "mac",
      "POST /api/task-ends": "mac",
      "POST /api/update/repository": "mac",
      "POST /api/workflows/folder": "mac",
      "POST /api/pair": "newcomer",
      "GET /api/notifications": "device",
      "POST /api/notifications": "device",
    },
  );
  assert.equal(new Set(routes.map(name)).size, routes.length);
});

test("A route that says nothing about access gets the strict rules", async (t) => {
  const path = "/sample/:id";
  const routes: Route[] = [
    { method: "GET", path, answer: () => ok() },
    { method: "POST", path, answer: () => ok() },
  ];
  const ask = async (
    asDevice: boolean,
    method: string,
    headers: Record<string, string> = {},
  ) => {
    const server = createServer(async (req, res) => {
      const own = "http://" + req.headers.host;
      const admitted = await admit(req, {
        publicOrigin: asDevice ? own : undefined,
        csrf: "token",
        findDevice: (token) => (token === "paired" ? "phone" : undefined),
        findLead: () => undefined,
        findName: () => undefined,
        findCheck: () => undefined,
        findLesson: () => undefined,
        findCompass: () => undefined,
        findGarden: () => undefined,
        findBlock: () => undefined,
        findChoice: () => undefined,
        findDesignCheck: () => undefined,
        findEnd: () => undefined,
        findJudge: () => undefined,
        findComparison: () => undefined,
        findSplit: () => undefined,
        findStarter: () => undefined,
        findTalk: () => undefined,
        findReview: () => undefined,
        findFix: () => undefined,
        // Anybody can reach the address of the devices.
        judge: async () => (asDevice ? assert.fail() : undefined),
        routes,
      });
      res.writeHead("status" in admitted ? admitted.status : 200).end();
    }).listen(0, "127.0.0.1");
    t.after(() => server.close());
    await once(server, "listening");
    const address = server.address();
    assert.ok(address && typeof address === "object");
    const origin = "http://127.0.0.1:" + address.port;
    const { status } = await fetch(origin + "/sample/1", {
      method,
      headers: { origin, "content-type": "application/json", ...headers },
      body: method === "POST" ? "{}" : undefined,
    });
    return status;
  };
  const token = { "x-ducky-token": "token" };
  const cookie = { cookie: "__Host-ducky=paired" };
  assert.equal(await ask(true, "GET"), 401);
  assert.equal(await ask(true, "GET", { cookie: "__Host-ducky=other" }), 401);
  assert.equal(await ask(true, "GET", cookie), 200);
  assert.equal(await ask(true, "POST", token), 401);
  assert.equal(await ask(true, "POST", cookie), 403);
  assert.equal(await ask(true, "POST", { ...cookie, ...token }), 200);
  assert.equal(await ask(false, "GET"), 200);
  assert.equal(await ask(false, "POST"), 403);
  assert.equal(await ask(false, "POST", token), 200);
});

test("No kind of key opens what the command shows, or sends an event", async (t) => {
  const { routes } = createDucky(fakeServices);
  // Each key is the name of the only question that knows it.
  const finders = [
    ...["findLead", "findName", "findCheck", "findLesson", "findCompass"],
    ...["findGarden", "findBlock", "findChoice", "findDesignCheck", "findEnd"],
    ...["findJudge", "findComparison", "findSplit", "findTalk", "findReview"],
    ...["findFix", "findStarter"],
  ];
  const given = {
    ...{ csrf: "token", routes },
    findDevice: () => undefined,
    judge: async () => undefined,
    ...Object.fromEntries(
      finders.map((kind) => [
        kind,
        (key: string) => (key === kind ? { id: "one" } : undefined),
      ]),
    ),
  } as unknown as Parameters<typeof admit>[1];
  const server = createServer(async (req, res) => {
    const admitted = await admit(req, given);
    const [status, body] =
      "status" in admitted ? [admitted.status, admitted.body] : [200, {}];
    res.writeHead(status).end(JSON.stringify(body));
  }).listen(0, "127.0.0.1");
  t.after(() => server.close());
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const origin = "http://127.0.0.1:" + address.port;
  for (const kind of finders)
    for (const [method, path] of [
      ["GET", "here"],
      ["GET", "needs"],
      ["GET", "work"],
      ["GET", "work/1"],
      ["GET", "events"],
      ["POST", "events"],
    ]) {
      const response = await fetch(`${origin}/api/${path}`, {
        method,
        headers: { authorization: "Bearer " + kind, "x-ducky-token": "token" },
      });
      assert.equal(response.status, 403, `${kind} ${method} ${path}`);
      assert.match((await response.json()).error, /^This key can only /);
    }
});
