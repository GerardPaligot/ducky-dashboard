import "../testing/setup.ts";
import { fakeServices } from "./services.fixture.ts";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { request, type IncomingHttpHeaders, type Server } from "node:http";
import { brotliDecompressSync, gunzipSync } from "node:zlib";
import { compress } from "../shared/compress.ts";
import { openPage } from "./page.fixture.ts";
import { join } from "node:path";
import { folder } from "../testing/folder.ts";
import { linkProject } from "./whole-page.fixture.ts";

const publicOrigin = "https://ducky.example.com";

async function start(t: TestContext) {
  const dbPath = join(folder("compress"), "db");
  linkProject(dbPath);
  const { local, remote } = openPage(
    {
      ...fakeServices,
      dbPath,
      readProjectSources: async () => ({
        tasks: Array.from({ length: 200 }, (_, i) => ({
          id: String(i + 1),
          title: "Task " + i,
          url: "",
        })),
        prs: [],
        errors: {},
      }),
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
  // fetch would hide how the answer was sent.
  return (from: "mac" | "device", path: string, accepted?: string) =>
    new Promise<{
      status?: number;
      headers: IncomingHttpHeaders;
      content: Buffer;
    }>((resolve, reject) => {
      request(
        {
          host: "127.0.0.1",
          port: ports[from],
          path,
          headers: {
            ...(from === "device" && { host: new URL(publicOrigin).host }),
            ...(accepted && { "accept-encoding": accepted }),
          },
        },
        async (response) => {
          const parts: Buffer[] = [];
          for await (const part of response) parts.push(part);
          resolve({
            status: response.statusCode,
            headers: response.headers,
            content: Buffer.concat(parts),
          });
        },
      )
        .on("error", reject)
        .end();
    });
}

test("A page is compressed for a browser that accepts it, and never kept", async (t) => {
  const get = await start(t);
  const plain = await get("mac", "/api/projects/abc");
  assert.equal(plain.headers["content-encoding"], undefined);
  const { tasks } = JSON.parse(plain.content.toString());
  assert.equal(tasks.length, 200);
  for (const [accepted, format, open] of [
    ["gzip, deflate, br, zstd", "br", brotliDecompressSync],
    ["gzip;q=1.0, br;q=0", "gzip", gunzipSync],
  ] as const) {
    const { headers, content } = await get(
      "mac",
      "/api/projects/abc",
      accepted,
    );
    assert.equal(headers["content-encoding"], format);
    assert.equal(headers.vary, "Accept-Encoding");
    assert.equal(headers["cache-control"], "no-store");
    assert.deepEqual(JSON.parse(open(content).toString()).tasks, tasks);
    assert.ok(content.length < plain.content.length / 4);
  }
});

test("A device that is not paired gets no data, compressed or not", async (t) => {
  const get = await start(t);
  for (const accepted of [undefined, "br"]) {
    const { status, headers, content } = await get(
      "device",
      "/api/snapshot",
      accepted,
    );
    assert.equal(status, 401);
    assert.equal(headers["cache-control"], "no-store");
    assert.doesNotMatch(content.toString(), /refresh|Task/);
  }
});

test("Pictures, fonts and short answers are sent as they are", async () => {
  const long = Buffer.alloc(5000);
  for (const [type, content] of [
    ["image/png", long],
    ["font/woff2", long],
    ["application/json", "{}"],
  ] as const) {
    const sent = await compress("br, gzip", type, content);
    assert.equal(sent.headers["Content-Encoding"], undefined);
    assert.equal(sent.content, content);
  }
});
