import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { type Checked, type Relay } from "../relay/index.ts";
import { type Child } from "./ssh.ts";
import { type Way } from "./way.ts";

// The way to the computers that joined, which call Ducky through the relay. Ducky cannot call
// them, so it can only use a connection that is there.

export function openJoined(relay: Pick<Relay, "listen" | "look">) {
  // The newest connection of each pairing, until a link takes it.
  const here = new Map<string, Checked>();
  const waiting = new Map<string, Set<() => void>>();

  const tell = (pairing: string) =>
    [...(waiting.get(pairing) ?? [])].forEach((worthIt) => worthIt());

  const stop = relay.listen("run", (connection) => {
    const { id } = connection.pairing;
    here.set(id, connection);
    void connection.ended.then(() => {
      if (here.get(id) === connection) here.delete(id);
    });
    tell(id);
  });

  // As a process, whose input and output are the connection.
  function open(pairing: string): Child {
    const child = new EventEmitter();
    const stderr = new PassThrough();
    const close = () => {
      child.emit("close", null);
      // The computer can have called before this one was over.
      if (here.has(pairing)) tell(pairing);
    };
    const connection = here.get(pairing);
    here.delete(pairing);
    if (!connection || connection.stream.destroyed) {
      setImmediate(close);
      const none = new PassThrough();
      return Object.assign(child, {
        ...{ stdin: none, stdout: none, stderr, kill: () => true },
      }) as unknown as Child;
    }
    const { stream } = connection;
    stream.once("close", close);
    return Object.assign(child, {
      ...{ stdin: stream, stdout: stream, stderr },
      kill: () => !!stream.destroy(),
    }) as unknown as Child;
  }

  return {
    way: (pairing: string): Way => ({
      open: () => open(pairing),
      reason() {
        const { pairings, state } = relay.look();
        if (!pairings.some((p) => p.id === pairing)) return "unpaired";
        return state === "ready" ? "asleep" : "relay";
      },
      listen(worthIt) {
        const all = waiting.get(pairing) ?? new Set();
        waiting.set(pairing, all.add(worthIt));
        return () => {
          all.delete(worthIt);
          if (!all.size && waiting.get(pairing) === all)
            waiting.delete(pairing);
        };
      },
    }),
    close: stop,
  };
}

export type Joined = ReturnType<typeof openJoined>;
