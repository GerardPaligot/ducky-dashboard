import { Duplex } from "node:stream";
import { WebSocket } from "ws";
import { messageLimit, passTo, paths } from "../../relay/wire.ts";
import { type RelayReason } from "../../shared/schema/relay.ts";

// Why the relay did not let one in.
export class NotOpen extends Error {
  readonly reason: RelayReason;
  constructor(reason: RelayReason) {
    super(`The relay cannot be used: ${reason}.`);
    this.reason = reason;
  }
}

// A web server in front of the relay gives the last two when the relay does not run. Some
// give 503 then, which the relay itself gives only to a computer.
const byStatus: Record<number, RelayReason> = {
  ...{ 401: "refused", 503: "full" },
  ...{ 502: "unreachable", 504: "unreachable" },
};

// The relay answers 404 to a computer that it does not know, and 401 to a Ducky. So a Ducky
// that gets 404 called something else.
const refusalOf = (status: number, path: string): RelayReason =>
  status === 404 && path.startsWith(paths.call)
    ? "refused"
    : (byStatus[status] ?? "other");

function reasonOf(error: NodeJS.ErrnoException): RelayReason {
  const { code = "", message } = error;
  if (/CERT|SIGNATURE|ISSUER/.test(code)) return "certificate";
  // The time limit of ws has no code.
  if (
    /timed out/.test(message) ||
    /^E(AI_|CONN|HOST|NET|NOTFOUND|PIPE|TIMEDOUT)/.test(code)
  )
    return "unreachable";
  return "other";
}

// Calls the relay. `opened` gets the connection before its first message.
export function openSocket<T>(
  { url, path, token }: { url: string; path: string; token: string },
  timeout: number,
  opened: (ws: WebSocket) => T,
) {
  const ws = new WebSocket(url.replace(/^http/, "ws") + path, {
    headers: { authorization: "Bearer " + token },
    perMessageDeflate: false,
    maxPayload: messageLimit,
    handshakeTimeout: timeout,
    followRedirects: false,
    // Also when the environment turns it off.
    rejectUnauthorized: true,
  });
  const result = new Promise<T>((resolve, reject) => {
    ws.on("open", () => resolve(opened(ws)));
    ws.on("unexpected-response", (request, { statusCode = 0 }) => {
      reject(new NotOpen(refusalOf(statusCode, path)));
      request.destroy();
    });
    // The listener stays, because an error without one would stop Ducky.
    ws.on("error", (error) => reject(new NotOpen(reasonOf(error))));
  });
  return { result, cut: () => ws.terminate() };
}

// The bytes of a connection, through the messages of the relay.
export function tunnelOf(ws: WebSocket): Duplex {
  const tunnel = new Duplex({
    read: () => ws.resume(),
    write(chunk: Buffer, _, done) {
      for (let at = 0; at < chunk.length; at += messageLimit) {
        const end = at + messageLimit;
        const isLast = end >= chunk.length;
        passTo(ws, chunk.subarray(at, end), (error) => {
          if (isLast) done(error);
        });
      }
    },
    final(done) {
      ws.close();
      done();
    },
    destroy(error, done) {
      ws.terminate();
      done(error);
    },
  });
  // Whoever uses it hears about its end. Without this, an error would stop Ducky.
  tunnel.on("error", () => {});
  ws.on("message", (data: Buffer, isBinary) => {
    if (!isBinary) tunnel.destroy();
    else if (!tunnel.push(data)) ws.pause();
  });
  ws.on("close", () => tunnel.push(null));
  ws.on("error", () => tunnel.destroy());
  return tunnel;
}

export const openTunnel = (
  to: { url: string; path: string; token: string },
  timeout: number,
) => openSocket(to, timeout, tunnelOf);
