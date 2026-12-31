// Joins two outgoing connections and copies their messages. What passes is encrypted
// between the two computers, so nothing here reads it, keeps it or writes it down.
import { createServer, type IncomingMessage } from "node:http";
import { type Duplex } from "node:stream";
import { WebSocketServer, type WebSocket } from "ws";
import { type Settings } from "./settings.ts";
import {
  doorsLimit,
  hashOf,
  isLong,
  isShort,
  messageLimit,
  passTo,
  paths,
  random,
} from "./wire.ts";

// In milliseconds. Only the tests change them.
const usualTimes = {
  headers: 10_000,
  // For Ducky to answer a call.
  answer: 10_000,
  // Without a message or a ping.
  silent: 20_000,
  // While something waits and nothing leaves.
  stuck: 30_000,
  look: 1_000,
  log: 60_000,
};

export type Times = typeof usualTimes;

const waitingCalls = 8;
const callsOfDoor = 2;
// A small message costs work too.
const leastCost = 4_096;
const leastWeight = 1_024;
// How many messages the system gets at once. It says only that all of them left, so with more
// a slow connection would look like one that is stuck.
const together = 2;

const weightOf = (data: Buffer) => Math.max(data.length, leastWeight);

type Pause = "waiting" | "full" | "rate";

function linkOf(ws: WebSocket, { bytesPerSecond, waitingBytes }: Settings) {
  const pauses = new Set<Pause>();
  const queue: Buffer[] = [];
  let inFlight = 0;
  let isEnding = false;
  let since = Date.now();
  let spent = 0;
  let timer: NodeJS.Timeout | undefined;
  function pump() {
    for (; inFlight < together && queue.length; inFlight++) {
      const data = queue.shift()!;
      passTo(ws, data, () => {
        inFlight--;
        link.waiting -= weightOf(data);
        link.movedAt = Date.now();
        if (link.waiting < waitingBytes / 4) link.drained();
        pump();
      });
    }
    if (isEnding && !inFlight) ws.close();
  }
  const link = {
    ws,
    waiting: 0,
    heardAt: Date.now(),
    movedAt: Date.now(),
    drained: () => {},
    isPaused: () => pauses.size > 0,
    pause(why: Pause) {
      pauses.add(why);
      ws.pause();
    },
    resume(why: Pause) {
      if (!pauses.delete(why) || pauses.size) return;
      link.heardAt = Date.now();
      ws.resume();
    },
    // Counts what arrived, and stops reading until the next second above the limit.
    heard(size: number) {
      const now = Date.now();
      link.heardAt = now;
      if (now - since >= 1000) {
        since = now;
        spent = 0;
      }
      spent += Math.max(size, leastCost);
      if (spent <= bytesPerSecond || pauses.has("rate")) return;
      link.pause("rate");
      timer = setTimeout(() => link.resume("rate"), since + 1000 - now);
    },
    send(data: Buffer) {
      if (!link.waiting) link.movedAt = Date.now();
      link.waiting += weightOf(data);
      queue.push(data);
      pump();
    },
    // After what waits.
    end() {
      isEnding = true;
      // One that is paused would not read that the other side closes too.
      link.resume("waiting");
      link.resume("full");
      pump();
    },
    cut: () => ws.terminate(),
  };
  ws.on("close", () => clearTimeout(timer));
  return link;
}

type Link = ReturnType<typeof linkOf>;

type Call = {
  doorHash: string;
  caller: Link;
  answer?: Link;
  timer: NodeJS.Timeout;
};

type Ducky = {
  link: Link;
  doors: Set<string>;
  // The oldest first.
  calls: Map<string, Call>;
};

export function createRelay(
  settings: Settings,
  log: (line: string) => void,
  changed: Partial<Times> = {},
) {
  const times = { ...usualTimes, ...changed };
  const duckies = new Map<string, Ducky>();
  const links = new Set<Link>();
  // Those of all Duckys. Each has two places.
  let calls = 0;
  const callsAtOnce = Math.floor(
    (settings.connections - settings.allow.size) / 2,
  );
  const counts = { refused: 0, full: 0, slow: 0, "too big": 0, bytes: 0 };
  const errors = new Map<string, number>();

  function failed(error: Error) {
    const { code = "other" } = error as NodeJS.ErrnoException;
    if (code === "WS_ERR_UNSUPPORTED_MESSAGE_LENGTH") counts["too big"]++;
    else errors.set(code, (errors.get(code) ?? 0) + 1);
  }

  let written = "";
  function writeCounts() {
    const line = Object.entries({
      ...{ connections: links.size, calls },
      ...counts,
      ...Object.fromEntries(errors),
    })
      .map(([name, count]) => `${name} ${count}`)
      .join(" · ");
    if (line !== written) log(line);
    written = line;
  }

  function open(ws: WebSocket) {
    const link = linkOf(ws, settings);
    links.add(link);
    ws.on("close", () => links.delete(link));
    ws.on("error", failed);
    ws.on("pong", () => link.heard(0));
    ws.on("ping", (data) => {
      link.heard(0);
      // One that does not read them gets no more.
      if (ws.bufferedAmount < messageLimit) ws.pong(data);
    });
    return link;
  }

  // `gently` lets the other side have what it did not get yet.
  function endCall(ducky: Ducky, id: string, gently = false) {
    const call = ducky.calls.get(id);
    if (!call) return;
    ducky.calls.delete(id);
    calls--;
    clearTimeout(call.timer);
    for (const link of [call.caller, call.answer])
      if (gently) link?.end();
      else link?.cut();
  }

  function endDucky(address: string, ducky: Ducky) {
    if (duckies.get(address) === ducky) duckies.delete(address);
    for (const id of ducky.calls.keys()) endCall(ducky, id);
    ducky.link.cut();
  }

  function join(ducky: Ducky, id: string, call: Call, answer: Link) {
    clearTimeout(call.timer);
    call.answer = answer;
    const copy = (from: Link, to: Link) => {
      from.ws.on("message", (data: Buffer, isBinary) => {
        if (!isBinary) return endCall(ducky, id);
        from.heard(data.length);
        counts.bytes += data.length;
        to.send(data);
        if (to.waiting > settings.waitingBytes) from.pause("full");
      });
      to.drained = () => from.resume("full");
      from.ws.on("close", () => endCall(ducky, id, true));
    };
    copy(call.caller, answer);
    copy(answer, call.caller);
    call.caller.resume("waiting");
  }

  function doorsIn(data: Buffer, isBinary: boolean) {
    if (isBinary) return;
    try {
      const { doors } = JSON.parse(String(data));
      if (Array.isArray(doors) && doors.length <= doorsLimit)
        return doors.every(isLong) ? new Set<string>(doors) : undefined;
    } catch {
      // It is not from Ducky.
    }
  }

  function addDucky(address: string, link: Link) {
    const before = duckies.get(address);
    if (before) endDucky(address, before);
    const ducky: Ducky = { link, doors: new Set(), calls: new Map() };
    duckies.set(address, ducky);
    link.ws.on("close", () => endDucky(address, ducky));
    link.ws.on("message", (data: Buffer, isBinary) => {
      link.heard(data.length);
      const doors = doorsIn(data, isBinary);
      if (!doors) return endDucky(address, ducky);
      ducky.doors = doors;
      for (const [id, { doorHash }] of ducky.calls)
        if (!doors.has(doorHash)) endCall(ducky, id);
    });
  }

  function addCall(ducky: Ducky, doorHash: string, link: Link) {
    const id = random(16);
    link.pause("waiting");
    const timer = setTimeout(() => endCall(ducky, id), times.answer);
    const call: Call = { doorHash, caller: link, timer };
    ducky.calls.set(id, call);
    calls++;
    // Also before the answer, when nothing is copied yet.
    link.ws.on("close", () => endCall(ducky, id, true));
    // It does not read its calls.
    if (ducky.link.ws.bufferedAmount > messageLimit) return ducky.link.cut();
    passTo(ducky.link.ws, JSON.stringify({ call: id }));
  }

  // What to do with a request that is accepted, or the status of its refusal.
  function check({ url = "", headers }: IncomingMessage) {
    const token = /^Bearer (\S+)$/.exec(headers.authorization ?? "")?.[1];
    const isAnswer = url.startsWith(paths.answer);
    if (url === paths.ducky || isAnswer) {
      const address = isLong(token) ? hashOf(token) : "";
      if (!settings.allow.has(address)) return 401;
      if (!isAnswer) return (link: Link) => addDucky(address, link);
      const id = url.slice(paths.answer.length);
      const ducky = duckies.get(address);
      const call = ducky?.calls.get(id);
      if (!ducky || !call || call.answer) return 404;
      return (link: Link) => join(ducky, id, call, link);
    }
    if (!url.startsWith(paths.call)) return 404;
    const ducky = duckies.get(url.slice(paths.call.length));
    const doorHash = isShort(token) ? hashOf(token) : "";
    if (!ducky?.doors.has(doorHash)) return 404;
    const all = [...ducky.calls];
    const same = all.filter(([, call]) => call.doorHash === doorHash);
    // The computer lost it and does not know yet that the relay still has it.
    const old = same.length >= callsOfDoor ? same[0] : undefined;
    const others = all.filter((call) => call !== old);
    if (
      others.length >= settings.callsOfEach ||
      calls - (old ? 1 : 0) >= callsAtOnce ||
      others.filter(([, call]) => !call.answer).length >= waitingCalls
    )
      return 503;
    return (link: Link) => {
      if (old) endCall(ducky, old[0]);
      addCall(ducky, doorHash, link);
    };
  }

  const sockets = new WebSocketServer({
    noServer: true,
    clientTracking: false,
    perMessageDeflate: false,
    autoPong: false,
    maxPayload: messageLimit,
  });
  const server = createServer(
    {
      maxHeaderSize: 8_192,
      headersTimeout: times.headers,
      requestTimeout: times.headers,
      connectionsCheckingInterval: times.look,
    },
    (_, response) => {
      counts.refused++;
      response.writeHead(404, { connection: "close" }).end();
    },
  );
  server.maxConnections = settings.connections + 100;
  const names = { 401: "Unauthorized", 404: "Not Found", 503: "Unavailable" };
  server.on("upgrade", (request: IncomingMessage, socket: Duplex, head) => {
    const accept = check(request);
    if (typeof accept === "function")
      return sockets.handleUpgrade(request, socket, head, (ws) =>
        accept(open(ws)),
      );
    counts[accept === 503 ? "full" : "refused"]++;
    socket.on("error", failed);
    socket.end(
      `HTTP/1.1 ${accept} ${names[accept]}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`,
      () => socket.destroy(),
    );
  });

  const looks = setInterval(() => {
    const now = Date.now();
    for (const link of links) {
      const isStuck = link.waiting > 0 && now - link.movedAt > times.stuck;
      if (isStuck) counts.slow++;
      if (isStuck || (!link.isPaused() && now - link.heardAt > times.silent))
        link.cut();
    }
  }, times.look);
  const lines = setInterval(writeCounts, times.log);

  return {
    server,
    async close() {
      clearInterval(looks);
      clearInterval(lines);
      const closed = new Promise((resolve) => server.close(resolve));
      for (const [address, ducky] of duckies) endDucky(address, ducky);
      for (const link of links) link.cut();
      server.closeAllConnections();
      await closed;
      writeCounts();
    },
  };
}

export type Relay = ReturnType<typeof createRelay>;
