import "../../testing/setup.ts";
import assert from "node:assert/strict";
import { once } from "node:events";
import { request, type Server } from "node:http";
import { type AddressInfo } from "node:net";
import { test, type TestContext } from "node:test";
import { openPage } from "../../server/page.fixture.ts";
import { fakeServices } from "../../server/services.fixture.ts";
import { devicesBeside } from "../doors.ts";
import { openDevices } from "./devices.ts";

const publicOrigin = "https://ducky.example.com";

async function open(t: TestContext) {
  const { csrf, local, remote, socket } = openPage(fakeServices, publicOrigin);
  t.after(() => local.close());
  local.listen(0, "127.0.0.1");
  await once(local, "listening");
  await openDevices(remote!, socket);
  const mac = "http://127.0.0.1:" + (local.address() as AddressInfo).port;
  const made = await fetch(mac + "/api/devices/key", {
    ...{ method: "POST", body: "{}" },
    headers: {
      ...{ "content-type": "application/json", origin: mac },
      "x-ducky-token": csrf,
    },
  });
  const { key } = (await made.json()) as { key: string };
  async function phone(path: string, headers = {}, body?: unknown) {
    const sent = request({
      ...{ socketPath: devicesBeside(socket), path, agent: false },
      method: body ? "POST" : "GET",
      headers: {
        host: new URL(publicOrigin).host,
        ...(body !== undefined && {
          ...{ "content-type": "application/json", origin: publicOrigin },
        }),
        ...headers,
      },
    });
    sent.end(body && JSON.stringify(body));
    const [response] = await once(sent, "response");
    let text = "";
    for await (const part of response) text += part;
    const cookie = response.headers["set-cookie"]?.[0].split(";")[0];
    return { status: response.statusCode, text, cookie };
  }
  return { key, phone, remote: remote!, socket };
}

const close = (server: Server) =>
  new Promise((done) => {
    server.close(done);
    server.closeAllConnections();
  });

test("A device pairs and reads through the socket, also after a restart of the dashboard", async (t) => {
  const { key, phone, remote, socket } = await open(t);
  const path = "/api/page/known";
  const none = await phone(path);
  assert.equal(none.status, 401);
  assert.match(none.text, /Pair this device first/);
  const { cookie } = await phone("/api/pair", {}, { key });
  assert.match(cookie!, /^__Host-ducky=/);
  assert.equal((await phone(path, { cookie })).status, 200);
  const other = { cookie, host: "ducky.example.org" };
  assert.equal((await phone(path, other)).status, 403);
  await close(remote);
  await openDevices(remote, socket);
  assert.equal((await phone(path, { cookie })).status, 200);
});
