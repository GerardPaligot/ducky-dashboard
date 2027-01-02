import "../../testing/setup.ts";
import assert from "node:assert/strict";
import { once } from "node:events";
import { existsSync, readdirSync } from "node:fs";
import { type AddressInfo } from "node:net";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { createDucky } from "../../server/server.ts";
import { fakeServices } from "../../server/services.fixture.ts";
import { type Services } from "../../server/services.ts";
import { openDevices } from "../../server/storage/devices.ts";
import { linkProject } from "../../server/whole-page.fixture.ts";
import { type PR } from "../../shared/schema/pulls.ts";
import { newDatabase } from "../../testing/database.ts";
import { folder } from "../../testing/folder.ts";
import { beside, openDoors } from "../doors.ts";
import { createDashboard } from "./serve.ts";

// The two services with nothing in common but the folder of the sockets.
function both(t: TestContext, more: Partial<Services> = {}) {
  const doors = beside(join(folder("d"), "any"));
  const services: Services = {
    ...{
      ...fakeServices,
      dbPath: newDatabase(join(folder("two"), "a.sqlite")),
    },
    readSources: async () => ({ tasks: [], prs: [], errors: {} }),
    ...more,
  };
  const service = async () => {
    const ducky = createDucky(services, {
      publicOrigin: "https://ducky.example.com",
    });
    t.after(ducky.close);
    await openDoors(doors, ducky);
    return ducky;
  };
  async function dashboard() {
    const { local, token } = createDashboard({
      ...{ socket: doors.dashboard, isOwn: async () => true },
      find: ({ url }) => ({
        path: url.pathname + url.search,
        isForAnyPage: true,
      }),
    });
    local.listen(0, "127.0.0.1");
    const close = () => (local.closeAllConnections(), local.close());
    t.after(close);
    await once(local, "listening");
    const origin = "http://127.0.0.1:" + (local.address() as AddressInfo).port;
    return {
      close,
      get: (path: string) => fetch(origin + path),
      post: (path: string, body: unknown) =>
        fetch(origin + path, {
          method: "POST",
          headers: {
            ...{ origin, "content-type": "application/json" },
            "x-ducky-token": token,
          },
          body: JSON.stringify(body),
        }),
    };
  }
  return { dashboard, service, services };
}

const repo = "example/app";
const star = { type: "star", id: "1", on: true };

test("Without the service, the page is there and says so, then comes back alone", async (t) => {
  const { dashboard, service } = both(t);
  const page = await dashboard();
  const first = await page.get("/api/snapshot");
  assert.equal(first.status, 503);
  const ducky = await service();
  assert.equal((await page.get("/api/snapshot")).status, 200);
  ducky.close();
  assert.equal((await page.get("/api/snapshot")).status, 503);
  assert.equal((await page.post("/api/stars", star)).status, 409);
  await service();
  assert.equal((await page.get("/api/snapshot")).status, 200);
});

test("Without the dashboard, the service goes on and still notifies", async (t) => {
  const sent: string[] = [];
  let ci: PR["ci"] = "pending";
  const dbPath = join(folder("two"), "a.sqlite");
  linkProject(dbPath);
  const read = async () => {
    const readAt = new Date().toISOString();
    const states = { tasks: new Map(), code: new Map([[repo, { readAt }]]) };
    const url = `https://github.com/${repo}/pull/7`;
    const pr = { number: 7, title: "Fix", url, branch: "fix", ci, mine: true };
    return {
      tasks: [],
      prs: [{ ...pr, review: "pending" as const }],
      errors: {},
      states,
    };
  };
  const { dashboard, service } = both(t, {
    ...{ dbPath, readProjectSources: read, readSources: read },
    async sendPush(_, { title }) {
      sent.push(title);
      return true;
    },
  });
  const ducky = await service();
  const devices = openDevices(dbPath);
  t.after(devices.close);
  devices.subscribe(
    "phone",
    {
      endpoint: "https://push.example.com/a",
      keys: { p256dh: "B", auth: "a" },
    },
    { agents: true, prs: true, titles: false },
  );
  const page = await dashboard();
  const project = "/api/projects/abc";
  assert.equal((await page.get(project)).status, 200);
  await ducky.observe();
  ci = "failed";
  assert.equal((await page.get(project + "?now")).status, 200);
  page.close();
  await ducky.observe();
  assert.deepEqual(sent, ["CI failed · PR #7"]);
  // Another one finds the same service, and its own page token works.
  const next = await dashboard();
  assert.equal((await next.get("/api/snapshot")).status, 200);
  assert.notEqual((await next.post("/api/stars", star)).status, 403);
});

test("A service that stops in the middle of a change never says that it worked", async (t) => {
  let started = () => {};
  const asked = new Promise<void>((resolve) => (started = resolve));
  const { dashboard, service } = both(t);
  const ducky = await service();
  ducky.routes.find((r) => r.path === "/api/stars")!.answer = () => {
    started();
    return new Promise<never>(() => {});
  };
  const page = await dashboard();
  const sent = page.post("/api/stars", star);
  await asked;
  ducky.close();
  const answer = await sent;
  assert.equal(answer.status, 502);
  assert.match((await answer.json()).error, /^Ducky did not confirm it\./);
});

test("The dashboard reads nothing of the service, whose home is elsewhere", async (t) => {
  const home = folder("their-home");
  const { dashboard, service, services } = both(t, { home });
  await service();
  const mine = folder("my-home");
  const { HOME } = process.env;
  process.env.HOME = mine;
  t.after(() => (process.env.HOME = HOME));
  const page = await dashboard();
  const answer = await page.get("/api/folders");
  assert.equal(answer.status, 200);
  assert.ok((await answer.text()).includes(home));
  assert.deepEqual(readdirSync(mine), []);
  assert.ok(existsSync(services.dbPath!));
});
