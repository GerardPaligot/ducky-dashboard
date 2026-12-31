// A Ducky, other computers and a real relay, with a dishonest one in front of it. The
// dishonest one sees all that a relay sees, and can do with it what it wants.
import { once } from "node:events";
import { createServer, type IncomingMessage } from "node:http";
import { type AddressInfo } from "node:net";
import { join as joinPath } from "node:path";
import { type Duplex } from "node:stream";
import { type TestContext } from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import { WebSocketServer, WebSocket } from "ws";
import { createRelay, type Times as RelayTimes } from "../../relay/relay.ts";
import { readSettings } from "../../relay/settings.ts";
import { hashOf, paths } from "../../relay/wire.ts";
import { type RelayKind } from "../../shared/schema/relay.ts";
import { folder } from "../../testing/folder.ts";
import { join, stay, type Saved, type StayState } from "./computer.ts";
import { openRelay, type Checked } from "./index.ts";
import { type Times } from "./times.ts";
import { openTunnel } from "./tunnel.ts";

export type Passing = {
  // "call" is the side of the computer, "answer" that of Ducky.
  side: "ducky" | "answer" | "call";
  toward: "relay" | "client";
  data: Buffer;
  isBinary: boolean;
};

export type Dishonest = {
  // What to send in place of a message. Without it, the message passes.
  change?: (passing: Passing) => Buffer[] | Promise<Buffer[]>;
  // Takes a request in place of the real relay.
  take?: (request: IncomingMessage, accept: () => WebSocket) => boolean;
  // Whether it leaves the pings without an answer, as a network that is gone.
  isMute?: boolean;
  // What it says to each Ducky that connects.
  tell?: string[];
  // All the messages and the headers that it saw.
  seen: Passing[];
  headers: string[];
  origin: string;
  cut(): void;
};

export const shortTimes: Partial<Times> = {
  ...{ beat: 40, look: 20, silent: 200, goodbye: 300 },
  waits: [20, 40, 80, 160],
};

export async function listen(
  server: ReturnType<typeof createServer>,
  port = 0,
) {
  server.listen(port, "127.0.0.1");
  await once(server, "listening");
  return (server.address() as AddressInfo).port;
}

const sideOf = ({ url = "" }: IncomingMessage) =>
  url.startsWith(paths.answer)
    ? "answer"
    : url.startsWith(paths.call)
      ? "call"
      : "ducky";

async function openDishonest(t: TestContext, real: () => string) {
  const server = createServer();
  const sockets = new WebSocketServer({
    ...{ noServer: true, autoPong: false },
  });
  const pairs = new Set<WebSocket>();
  const me: Dishonest = {
    ...{ seen: [], headers: [], origin: "" },
    cut: () => pairs.forEach((ws) => ws.terminate()),
  };
  const add = (ws: WebSocket) => {
    pairs.add(ws);
    ws.on("error", () => {});
    ws.on("ping", (data) => {
      if (!me.isMute) ws.pong(data);
    });
    ws.on("close", () => pairs.delete(ws));
  };
  function copy(
    from: WebSocket,
    to: WebSocket,
    about: Omit<Passing, "data" | "isBinary">,
  ) {
    // One after the other, also when one waits.
    let last: Promise<unknown> = Promise.resolve();
    from.on("message", (data: Buffer, isBinary) => {
      const passing = { ...about, data: Buffer.from(data), isBinary };
      me.seen.push(passing);
      const send = (parts: Buffer[]) =>
        parts.forEach((part) => to.send(part, { binary: isBinary }));
      if (!me.change) return send([data]);
      const next = Promise.resolve(me.change(passing));
      last = Promise.all([last, next]).then(([, parts]) => send(parts));
    });
    from.on("close", () => void last.then(() => to.close()));
  }
  server.on("upgrade", (request: IncomingMessage, socket, head) => {
    me.headers.push(request.url + " " + JSON.stringify(request.headers));
    const accept = (then: (ws: WebSocket) => void) =>
      sockets.handleUpgrade(request, socket, head, (ws) => {
        add(ws);
        then(ws);
      });
    // It gives the connection at once.
    const taken = () => {
      let given!: WebSocket;
      accept((ws) => (given = ws));
      return given;
    };
    if (me.take?.(request, taken)) return;
    const there = new WebSocket(real() + request.url, {
      headers: { authorization: request.headers.authorization },
      perMessageDeflate: false,
    });
    add(there);
    there.on("unexpected-response", (_, { statusCode }) =>
      socket.end(`HTTP/1.1 ${statusCode} No\r\nContent-Length: 0\r\n\r\n`),
    );
    there.on("error", () => socket.destroy());
    there.on("open", () =>
      accept((ws) => {
        const side = sideOf(request);
        copy(ws, there, { side, toward: "relay" });
        copy(there, ws, { side, toward: "client" });
        if (side === "ducky") me.tell?.forEach((text) => ws.send(text));
      }),
    );
  });
  me.origin = "http://127.0.0.1:" + (await listen(server));
  t.after(() => {
    me.cut();
    server.close();
  });
  return me;
}

// `real` is the relay, which can stop and start again on its port.
export async function openWorld(
  t: TestContext,
  {
    env,
    relayTimes,
    times = shortTimes,
    dbPath = joinPath(folder("relay"), "projects.sqlite"),
  }: {
    env?: Record<string, string>;
    relayTimes?: Partial<RelayTimes>;
    times?: Partial<Times>;
    dbPath?: string;
  } = {},
) {
  let port = 0;
  let real: ReturnType<typeof createRelay> | undefined;
  const notes: string[] = [];
  const dishonest = await openDishonest(t, () => "ws://127.0.0.1:" + port);
  const open = () =>
    openRelay({ dbPath, note: (text) => void notes.push(text), times });
  let ducky = open();
  ducky.use(dishonest.origin);
  const [, address] = ducky.look().allow.split("=");
  const world = {
    ...{ dbPath, dishonest, notes, address },
    ducky: () => ducky,
    restartDucky() {
      ducky.close();
      ducky = open();
    },
    async startRelay() {
      const settings = readSettings({ RELAY_ALLOW: world.address, ...env });
      real = createRelay(settings, () => {}, { look: 50, ...relayTimes });
      port = await listen(real.server, port);
    },
    async stopRelay() {
      await real?.close();
      real = undefined;
      // Else the next `ready` would believe the old connection.
      await until(() => ducky.look().state !== "ready");
    },
    ready: () => until(() => ducky.look().state === "ready"),
    link: (kind: RelayKind = "use") => ducky.offer(kind).link,
    pair: (name = "Studio", kind: RelayKind = "use") =>
      join(world.link(kind), {
        ...{ name, times, agree: () => true, save: () => {} },
      }),
    // A paired computer that stays, with its connections and its states.
    stay(saved: Saved) {
      const connections: Checked[] = [];
      const states: StayState[] = [];
      const waiting: ((connection: Checked) => void)[] = [];
      const me = stay(saved, {
        times,
        connected(connection) {
          connections.push(connection);
          waiting.splice(0).forEach((tell) => tell(connection));
        },
        changed: (state) => void states.push(state),
      });
      t.after(() => me.close());
      return {
        ...{ me, connections, states },
        next: () =>
          new Promise<Checked>((resolve) => void waiting.push(resolve)),
      };
    },
    // The connections of this kind on the side of Ducky.
    listen(kind: RelayKind = "use") {
      const found: Checked[] = [];
      const stop = ducky.listen(
        kind,
        (connection) => void found.push(connection),
      );
      return { found, stop };
    },
  };
  t.after(async () => {
    ducky.close();
    await real?.close();
  });
  await world.startRelay();
  await world.ready();
  return world;
}

export type World = Awaited<ReturnType<typeof openWorld>>;

export async function until(isTrue: () => boolean, within = 5_000) {
  const end = Date.now() + within;
  while (!isTrue()) {
    if (Date.now() > end) throw Error("It did not happen: " + isTrue);
    await wait(5);
  }
}

// Both sides of a connection of a new pairing.
export async function connected(world: World, kind: RelayKind = "use") {
  const { found, stop } = world.listen(kind);
  const saved = await world.pair("Studio", kind);
  const there = world.stay(saved);
  const [computer] = await Promise.all([
    there.next(),
    until(() => found.length > 0),
  ]);
  return { saved, there, computer, ducky: found[0], found, stop };
}

// The next bytes of a stream, or what arrived before its end.
export async function read(stream: Duplex, length: number) {
  let got = Buffer.alloc(0);
  while (got.length < length && !stream.readableEnded && !stream.destroyed) {
    const part: Buffer | null = stream.read();
    if (part) got = Buffer.concat([got, part]);
    else await wait(2);
  }
  return got;
}

// Calls Ducky at the relay with the door of a computer, as the relay itself can do.
export const callWith = (
  world: World,
  door: string,
  url = world.dishonest.origin,
) =>
  openTunnel({ url, path: paths.call + world.address, token: door }, 2_000)
    .result;

// Lets a computer that was removed through: the real relay hears of its door again.
export function keepDoor(world: World, door: string) {
  world.dishonest.change = ({ side, toward, data }) => {
    if (side !== "ducky" || toward !== "relay") return [data];
    const { doors } = JSON.parse(String(data));
    return [Buffer.from(JSON.stringify({ doors: [...doors, hashOf(door)] }))];
  };
}

// Of an invented relay.example.com, valid for 100 years. It protects nothing.
export const certificate = {
  key: `-----BEGIN PRIVATE KEY-----
MIGHAgEAMBMGByqGSM49AgEGCCqGSM49AwEHBG0wawIBAQQg3J9bSEc5NYU4H6H6
vKdEoLryWGt1SmnYwygX7NFLJ7ShRANCAAQkfpe59YY5DzH92+EW7/QiuS0Ugye7
GnRTjA2ovgZdKv1u90ZK03ltDlZV6hjUEjLq3KMnopzyDkB3dRrC/dsB
-----END PRIVATE KEY-----`,
  cert: `-----BEGIN CERTIFICATE-----
MIIBrDCCAVOgAwIBAgIUer0dK0A2SOFIJPUY23+Kp16QDJYwCgYIKoZIzj0EAwIw
HDEaMBgGA1UEAwwRcmVsYXkuZXhhbXBsZS5jb20wIBcNMjYxMjMxMTQzODAxWhgP
MjEyNjEyMDcxNDM4MDFaMBwxGjAYBgNVBAMMEXJlbGF5LmV4YW1wbGUuY29tMFkw
EwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEJH6XufWGOQ8x/dvhFu/0IrktFIMnuxp0
U4wNqL4GXSr9bvdGStN5bQ5WVeoY1BIy6tyjJ6Kc8g5Ad3Uawv3bAaNxMG8wHQYD
VR0OBBYEFE+mkHPxqWJf48ImAebfmzhFmR+PMB8GA1UdIwQYMBaAFE+mkHPxqWJf
48ImAebfmzhFmR+PMA8GA1UdEwEB/wQFMAMBAf8wHAYDVR0RBBUwE4IRcmVsYXku
ZXhhbXBsZS5jb20wCgYIKoZIzj0EAwIDRwAwRAIgP3fGTexwhdsB5QiimlQBECH3
M+OaAtV+qa9Z/4JbMhICIHBCDOCqH2/UAhESsRvRZV7bP75H0hIEmquvmWSoHtOO
-----END CERTIFICATE-----`,
};
