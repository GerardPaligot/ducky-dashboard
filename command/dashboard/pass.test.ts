import "../../testing/setup.ts";
import assert from "node:assert/strict";
import { once } from "node:events";
import {
  createServer,
  request,
  type IncomingHttpHeaders,
  type RequestListener,
  type Server,
} from "node:http";
import { type AddressInfo } from "node:net";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { folder } from "../../testing/folder.ts";
import { createDashboard } from "./serve.ts";

const publicOrigin = "https://ducky.example.com";

// A dashboard in front of a service that says what the test wants.
async function open(t: TestContext, answer: RequestListener) {
  const socket = join(folder("d"), "dashboard.sock");
  const service = createServer(answer);
  const start = async () => {
    service.listen(socket);
    await once(service, "listening");
  };
  await start();
  const { local, remote, token } = createDashboard({
    ...{ publicOrigin, socket, isOwn: async () => true },
    find: ({ url }) => ({
      ...{ path: url.pathname + url.search, isForAnyPage: true },
      isPairing: url.pathname === "/api/pair",
    }),
  });
  const portOf = async (server: Server) => {
    server.listen(0, "127.0.0.1");
    t.after(() => (server.closeAllConnections(), server.close()));
    await once(server, "listening");
    return (server.address() as AddressInfo).port;
  };
  const ports = { mac: await portOf(local), device: await portOf(remote!) };
  const origins = {
    ...{ mac: "http://127.0.0.1:" + ports.mac, device: publicOrigin },
  };
  const stop = async () => {
    service.closeAllConnections();
    if (service.listening) await new Promise((done) => service.close(done));
  };
  t.after(stop);
  const ask = async (
    path: string,
    body?: string | Buffer,
    headers: Record<string, string> = {},
    from: "mac" | "device" = "mac",
  ) => {
    const origin = origins[from];
    const sent = request({
      ...{ host: "127.0.0.1", port: ports[from], path, agent: false },
      method: body === undefined ? "GET" : "POST",
      headers: {
        host: new URL(origin).host,
        ...(body !== undefined && { origin, "x-ducky-token": token }),
        ...headers,
      },
    });
    sent.end(body);
    const [response] = await once(sent, "response");
    const parts: Buffer[] = [];
    for await (const part of response) parts.push(part);
    return {
      status: response.statusCode as number,
      headers: response.headers as IncomingHttpHeaders,
      bytes: Buffer.concat(parts),
    };
  };
  return { ask, start, stop, token };
}

const read = async (req: AsyncIterable<Buffer>) => {
  const parts: Buffer[] = [];
  for await (const part of req) parts.push(part);
  return Buffer.concat(parts);
};

test("A change and its answer pass as they came, and nobody reads them", async (t) => {
  // No JSON, and no text either.
  const body = Buffer.from([0, 255, 123, 10, 200]);
  const seen: { headers: IncomingHttpHeaders; bytes: Buffer }[] = [];
  const { ask } = await open(t, async (req, res) => {
    seen.push({ headers: req.headers, bytes: await read(req) });
    res.writeHead(418, {
      ...{ "X-Ducky-Changed": "run 7", "Content-Encoding": "br" },
    });
    res.end(body);
  });
  const answer = await ask("/api/x?a=%20b", body, {
    ...{ "content-type": "application/json", "accept-encoding": "br" },
    ...{ cookie: "a=1", "x-ducky-from": "device", "x-forwarded-for": "1" },
    "user-agent": "private",
  });
  assert.equal(answer.status, 418);
  assert.deepEqual(answer.bytes, body);
  assert.equal(answer.headers["x-ducky-changed"], "run 7");
  assert.equal(answer.headers["content-encoding"], "br");
  assert.equal(answer.headers["x-ducky-token"], undefined);
  assert.match(
    String(answer.headers["content-security-policy"]),
    /frame-ancestors 'none'/,
  );
  const [{ bytes, headers }] = seen;
  assert.deepEqual(bytes, body);
  const { connection: _, host: __, ...said } = headers;
  assert.deepEqual(said, {
    ...{ "content-type": "application/json", "accept-encoding": "br" },
    "x-ducky-from": "mac",
    "content-length": "5",
  });
});

test("A part of a video and the token of the page pass too", async (t) => {
  const { ask, token } = await open(t, (req, res) => {
    assert.equal(req.headers.range, "bytes=2-3");
    res.writeHead(206, { "Content-Range": "bytes 2-3/9" }).end("cd");
  });
  const answer = await ask("/api/x", undefined, { range: "bytes=2-3" });
  assert.equal(answer.status, 206);
  assert.equal(answer.headers["content-range"], "bytes 2-3/9");
  assert.equal(String(answer.bytes), "cd");
  assert.equal(answer.headers["x-ducky-token"], token);
});

test("The service says which device asks, and gives its cookie", async (t) => {
  const seen: (string | string[] | undefined)[][] = [];
  const { ask } = await open(t, (req, res) => {
    const { headers } = req;
    seen.push([
      ...[headers["x-ducky-from"], headers["x-ducky-device"]],
      headers["user-agent"],
    ]);
    const isKnown = headers["x-ducky-from"] !== "newcomer";
    if (!isKnown && req.url !== "/api/pair") res.writeHead(401).end("{}");
    else res.setHeader("X-Ducky-Remember", "secret").end("{}");
  });
  const agent = { "user-agent": "iPhone" };
  const refused = await ask("/api/x", undefined, agent, "device");
  // Who is not paired learns no token.
  assert.deepEqual(
    [refused.status, refused.headers["x-ducky-token"]],
    [401, undefined],
  );
  const paired = await ask("/api/pair", "{}", agent, "device");
  assert.match(
    paired.headers["set-cookie"]![0],
    /^__Host-ducky=secret; .*Secure; HttpOnly; SameSite=Lax$/,
  );
  assert.equal(paired.headers["x-ducky-remember"], undefined);
  const cookie = "__Host-ducky=secret";
  await ask("/api/x", undefined, { cookie }, "device");
  assert.deepEqual(seen, [
    ["newcomer", undefined, undefined],
    // For the name of the device.
    ["newcomer", undefined, "iPhone"],
    ["device", "secret", undefined],
  ]);
});

test("Each way to lose the service says what is known, and the page comes back alone", async (t) => {
  let breaks = false;
  let changes = 0;
  const { ask, start, stop } = await open(t, async (req, res) => {
    await read(req);
    if (req.method === "POST") changes++;
    if (breaks) req.socket.destroy();
    else res.end('{"ok":true}');
  });
  const says = async (body?: string) => {
    const { bytes, status } = await ask("/api/x", body);
    return [status, JSON.parse(String(bytes)).error];
  };
  assert.deepEqual(await says(), [200, undefined]);
  breaks = true;
  assert.deepEqual(await says(), [
    ...[503, "The service of Ducky does not answer."],
  ]);
  assert.deepEqual(await says("{}"), [
    ...[502, "Ducky did not confirm it. Look before you try again."],
  ]);
  // It is never sent a second time.
  assert.equal(changes, 1);
  await stop();
  assert.deepEqual(await says(), [
    ...[503, "The service of Ducky does not answer."],
  ]);
  assert.deepEqual(await says("{}"), [409, "Nothing was sent. Try again."]);
  breaks = false;
  await start();
  assert.deepEqual(await says(), [200, undefined]);
  assert.deepEqual(await says("{}"), [200, undefined]);
});

test("An answer that stops in the middle does not look whole", async (t) => {
  const { ask } = await open(t, (_, res) => {
    res.writeHead(200, { "Content-Length": "10" });
    res.write("half");
    setImmediate(() => res.destroy());
  });
  await assert.rejects(ask("/api/x"));
});
