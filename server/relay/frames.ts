// The messages inside TLS. TLS says that nothing was changed, and these say that the other
// side is still there, and that it ended on purpose.
import { Duplex } from "node:stream";
import { messageLimit } from "../../relay/wire.ts";
import { listenFor, type Times } from "./times.ts";

const heartbeat = 0;
const theEnd = 0xffffffff;
const headerLength = 4;

export type Ending = "closed" | "lost" | "removed" | "replaced";

export type Framed = {
  // Bytes in order, or it is destroyed.
  stream: Duplex;
  // Never rejects.
  ended: Promise<Ending>;
  // Ends both directions, after what was written.
  end(): void;
  // Ends at once.
  cut(why: Ending): void;
};

const headerOf = (length: number) => {
  const header = Buffer.alloc(headerLength);
  header.writeUInt32BE(length);
  return header;
};

// `socket` is the TLS inside `raw`, which carries it.
export function framesOf(
  socket: Duplex,
  raw: Duplex,
  times: Pick<Times, "beat" | "look" | "silent" | "goodbye">,
): Framed {
  const { promise: ended, resolve } = Promise.withResolvers<Ending>();
  const ear = listenFor(times);
  let isOver = false;
  // The part of a frame that arrived.
  let rest: Buffer = Buffer.alloc(0);

  // Nothing is read or written after this.
  function finish(why: Ending) {
    if (isOver) return false;
    isOver = true;
    clearInterval(beats);
    clearInterval(looks);
    resolve(why);
    return true;
  }

  function cut(why: Ending) {
    if (!finish(why)) return;
    stream.destroy();
    socket.destroy();
    raw.destroy();
  }

  // Lets what was written arrive. A connection that is cut can lose it.
  function leave() {
    if (!finish("closed")) return;
    raw.end();
    raw.resume();
    const limit = setTimeout(() => raw.destroy(), times.goodbye);
    raw.once("close", () => {
      clearTimeout(limit);
      socket.destroy();
    });
  }

  const stream = new Duplex({
    // It ends its own side when the other one ended.
    allowHalfOpen: false,
    read: () => void socket.resume(),
    write(chunk: Buffer, _, done) {
      if (isOver) return done(Error("This connection is over."));
      // An empty frame would be a heartbeat.
      if (!chunk.length) return done();
      socket.cork();
      for (let at = 0; at < chunk.length; at += messageLimit) {
        const part = chunk.subarray(at, at + messageLimit);
        socket.write(headerOf(part.length));
        socket.write(part, at + messageLimit < chunk.length ? undefined : done);
      }
      socket.uncork();
    },
    final(done) {
      if (isOver) return done();
      const limit = setTimeout(() => cut("lost"), times.goodbye);
      socket.write(headerOf(theEnd), () => {
        clearTimeout(limit);
        leave();
        done();
        // After who uses it heard that all of it left.
        setImmediate(() => stream.destroy());
      });
    },
    destroy(error, done) {
      done(error);
      // The one who uses it destroyed it.
      cut("lost");
    },
  });

  function read(part: Buffer) {
    ear.heard();
    rest = rest.length ? Buffer.concat([rest, part]) : part;
    while (!isOver && rest.length >= headerLength) {
      const length = rest.readUInt32BE();
      if (length === theEnd) {
        stream.push(null);
        return leave();
      }
      if (length > messageLimit) return cut("lost");
      if (rest.length < headerLength + length) return;
      const data = rest.subarray(headerLength, headerLength + length);
      rest = rest.subarray(headerLength + length);
      if (length !== heartbeat && !stream.push(data)) socket.pause();
    }
  }

  const beats = setInterval(() => {
    // What waits says the same.
    if (!socket.writableNeedDrain) socket.write(headerOf(heartbeat));
  }, times.beat);
  const looks = setInterval(() => {
    // While nobody reads, nothing can be heard.
    if (socket.isPaused()) ear.heard();
    else if (ear.isLost()) cut("lost");
  }, times.look);

  // Without a listener, an error would stop Ducky.
  for (const one of [socket, raw, stream]) one.on("error", () => cut("lost"));
  // Node gives the same end for a clean one and for one that the relay cut.
  socket.on("end", () => cut("lost"));
  socket.on("close", () => cut("lost"));
  raw.on("close", () => cut("lost"));
  socket.on("data", read);
  return { stream, ended, end: () => void stream.end(), cut };
}
