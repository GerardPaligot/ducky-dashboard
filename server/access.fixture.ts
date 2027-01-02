// A Ducky with remote access, asked from its computer and from a paired device.
import { fakeServices } from "./services.fixture.ts";
import { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { request, type Server } from "node:http";
import { type Route } from "./route.ts";
import { createDucky } from "./server.ts";

const publicOrigin = "https://ducky.example.com";
const { host: publicHost } = new URL(publicOrigin);

export type Asked = Pick<Route, "method" | "path">;

export const pairing = "/api/pair";

// An address that the route accepts.
const sample = (path: string) =>
  path.replace(":id", crypto.randomUUID()).replace(/:\w+/, "123");

export type Answer = { status: number; error?: string; cookie?: string };

export async function start(
  t: TestContext,
  more: Partial<typeof fakeServices> = {},
) {
  const { local, remote, routes } = createDucky(
    {
      ...fakeServices,
      ...more,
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
  return { send, token, pair, routes, origin: origins.mac };
}
