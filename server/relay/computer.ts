// The side of the other computer: it pairs once with a link, then keeps a connection to
// Ducky. It runs without the rest of the server, so it imports nothing else from there.
import { hashOf, paths, random } from "../../relay/wire.ts";
import { type RelayKind, type RelayReason } from "../../shared/schema/relay.ts";
import { framesOf } from "./frames.ts";
import { type Checked } from "./index.ts";
import { partsOf } from "./link.ts";
import { hello, readLine, verdict, writeLine } from "./pairing.ts";
import { createRetry } from "./retry.ts";
import { identityOf, secureAsComputer } from "./secure.ts";
import { usualTimes, type Times } from "./times.ts";
import { NotOpen, openTunnel } from "./tunnel.ts";

// What this computer needs to come back. It has a secret, so the caller keeps it in a file
// that only its account can read.
export type Saved = {
  url: string;
  address: string;
  id: string;
  secret: string;
  door: string;
  kind: RelayKind;
  // The name of the computer of Ducky.
  ducky: string;
};

export type StayState = {
  state: "connecting" | "ready" | "away" | "closed";
  since: string;
  // The relay gives "refused" for a computer that was removed, and for a Ducky that is away.
  reason?: RelayReason;
};

const sentences = {
  unreachable: "The relay or Ducky does not answer. Try again.",
  certificate: "The certificate of the relay is not valid.",
  refused:
    "The link was used, is too old, or Ducky is away. Create a new one with ducky pair.",
  full: "The relay is full. Try again later.",
  other: "The relay does not answer as it should. Check its address.",
  declined: "Nothing was paired.",
  // The answer was lost, so only a try with `stay` can tell.
  unknown:
    "The answer of Ducky was lost, so it is not known if they are paired.",
};

export class NotJoined extends Error {
  readonly reason: keyof typeof sentences;
  constructor(reason: keyof typeof sentences) {
    super(sentences[reason]);
    this.reason = reason;
  }
}

// One try, with one time limit for all of it.
function open(
  { url, address, door }: Pick<Saved, "url" | "address" | "door">,
  identity: string,
  secret: string,
  times: Times,
) {
  const to = { url, path: paths.call + address, token: door };
  const tunnel = openTunnel(to, times.attempt);
  const limit = setTimeout(tunnel.cut, times.attempt);
  const result = (async () => {
    try {
      const raw = await tunnel.result;
      const socket = await secureAsComputer(raw, identity, secret);
      return framesOf(socket, raw, times);
    } finally {
      clearTimeout(limit);
    }
  })();
  return { result, cut: tunnel.cut };
}

const reasonOf = (error: unknown): RelayReason =>
  error instanceof NotOpen ? error.reason : "unreachable";

// Pairs this computer. `save` ends before Ducky hears of the new key, so an error with the
// reason "unknown" means that `stay` can work with what was saved. Nothing is sent twice.
export async function join(
  link: string,
  {
    name,
    agree,
    save,
    times: changed,
  }: {
    name: string;
    // Whether the owner wants it, once Ducky proved that it made this link.
    agree(about: {
      ducky: string;
      kind: RelayKind;
    }): boolean | Promise<boolean>;
    save(saved: Saved): void | Promise<void>;
    times?: Partial<Times>;
  },
): Promise<Saved> {
  const parts = partsOf(link);
  const { url, address } = parts;
  const framed = await open(parts, identityOf("link", parts.id), parts.secret, {
    ...usualTimes,
    ...changed,
  }).result.catch((error) => {
    // Ducky did not take the key of the link.
    throw new NotJoined(error instanceof NotOpen ? error.reason : "refused");
  });
  const { stream } = framed;
  let isOver = false;
  void framed.ended.then(() => (isOver = true));
  try {
    const about = await readLine(stream, hello).catch(() => {
      throw new NotJoined("refused");
    });
    if (!(await agree(about))) throw new NotJoined("declined");
    const own = { id: random(16), secret: random(32), door: random(16) };
    const saved: Saved = { url, address, ...own, ...about };
    if (isOver) throw new NotJoined("refused");
    await save(saved);
    if (isOver) throw new NotJoined("refused");
    writeLine(stream, {
      ...{ id: own.id, name, secret: own.secret },
      doorHash: hashOf(own.door),
    });
    const { ok } = await readLine(stream, verdict).catch(() => {
      throw new NotJoined("unknown");
    });
    if (!ok) throw new NotJoined("refused");
    return saved;
  } finally {
    framed.end();
  }
}

// Keeps one connection to Ducky, and connects again by itself until `close`.
export function stay(
  saved: Saved,
  {
    connected,
    changed,
    times: other,
  }: {
    connected(connection: Checked): void;
    changed(state: StayState): void;
    times?: Partial<Times>;
  },
) {
  const times = { ...usualTimes, ...other };
  const retry = createRetry(times);
  let state: StayState = {
    state: "connecting",
    since: new Date().toISOString(),
  };
  let isClosed = false;
  let timer: NodeJS.Timeout | undefined;
  let cut = () => {};

  function show(next: StayState["state"], reason?: RelayReason) {
    if (state.state === next && state.reason === reason) return;
    const since = state.state === next ? state.since : new Date().toISOString();
    state = { state: next, since, reason };
    changed(state);
  }

  function later(reason: RelayReason) {
    if (isClosed) return;
    show("away", reason);
    timer = setTimeout(attempt, retry.next());
  }

  async function attempt() {
    timer = undefined;
    const { id, kind, secret, ducky: name } = saved;
    const socket = open(saved, identityOf("pairing", id), secret, times);
    cut = socket.cut;
    try {
      const framed = await socket.result;
      if (isClosed) return framed.cut("closed");
      cut = () => framed.cut("closed");
      retry.opened();
      show("ready");
      const { stream, ended, end } = framed;
      connected({ pairing: { id, name, kind }, stream, ended, end });
      await ended;
      later("unreachable");
    } catch (error) {
      later(reasonOf(error));
    }
  }

  void attempt();
  return {
    state: () => state,
    // Does not wait for the next try, such as after a sleep.
    again() {
      if (!timer) return;
      clearTimeout(timer);
      void attempt();
    },
    close() {
      isClosed = true;
      clearTimeout(timer);
      timer = undefined;
      cut();
      show("closed");
    },
  };
}
