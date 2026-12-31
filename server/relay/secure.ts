// The encryption between the two computers: TLS 1.3 with a key that only they know, inside
// what the relay copies. `.agents/docs/flows/relay.md` says which attack each rule stops.
import { type Duplex } from "node:stream";
import { connect, createServer, type TLSSocket } from "node:tls";

const version = {
  minVersion: "TLSv1.3",
  maxVersion: "TLSv1.3",
  // Node accepts no other one with a shared key.
  ciphers: "TLS_AES_128_GCM_SHA256",
} as const;

export class NotSecure extends Error {
  constructor() {
    super("The other side did not prove that it has the key.");
  }
}

const bytesOf = (secret: string) => Buffer.from(secret, "base64url");

// The relay can read it, so it has only an ID.
export const identityOf = (what: "link" | "pairing", id: string) =>
  `1:${what}:${id}`;

// The relay can end a connection before the key is checked. After that, its end can come
// before the last bytes were read, so `framesOf` looks at it.
function onEarlyEnd(raw: Duplex, fail: () => void) {
  raw.once("close", fail).once("end", fail);
  return () => void raw.off("close", fail).off("end", fail);
}

// `find` gives the owner of an identity, and is asked again once the other side proved that
// it has the key: the pairing can be gone since.
export function secureAsDucky<Found extends { secret: string }>(
  raw: Duplex,
  find: (identity: string) => Found | undefined,
) {
  return new Promise<{ socket: TLSSocket; found: Found }>((resolve, reject) => {
    let known: { identity: string; found: Found } | undefined;
    const fail = () => {
      raw.destroy();
      reject(new NotSecure());
    };
    // One for each connection. With one for all, a removed computer came back with its old
    // session, and nothing asked for its key.
    const server = createServer({
      ...version,
      pskCallback(_, identity) {
        const found = find(identity);
        known = found && { identity, found };
        return found ? bytesOf(found.secret) : null;
      },
    });
    server.on("tlsClientError", fail);
    server.on("secureConnection", (socket) => {
      socket.on("error", () => {
        socket.destroy();
        raw.destroy();
      });
      if (!known || find(known.identity)?.secret !== known.found.secret) {
        socket.destroy();
        return fail();
      }
      isChecked();
      resolve({ socket, found: known.found });
    });
    const isChecked = onEarlyEnd(raw, fail);
    server.emit("connection", raw);
  });
}

export function secureAsComputer(
  raw: Duplex,
  identity: string,
  secret: string,
) {
  return new Promise<TLSSocket>((resolve, reject) => {
    const fail = () => {
      socket.destroy();
      raw.destroy();
      reject(new NotSecure());
    };
    // Only the key counts. A relay with a certificate that this computer trusts is refused.
    const socket = connect({
      ...version,
      socket: raw,
      pskCallback: () => ({ psk: bytesOf(secret), identity }),
      rejectUnauthorized: true,
      ca: [],
      checkServerIdentity: () => Error("A certificate is not accepted here."),
    });
    socket.on("error", fail);
    socket.once("secureConnect", () => {
      // Node says that a shared key is a session that is used again.
      if (
        Object.keys(socket.getPeerCertificate()).length ||
        !socket.isSessionReused()
      )
        return fail();
      isChecked();
      resolve(socket);
    });
    const isChecked = onEarlyEnd(raw, fail);
  });
}
