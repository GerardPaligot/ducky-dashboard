// The side of Ducky: it calls the relay, and answers the computers that call it there. The
// rest of Ducky imports only this file.
import { hostname } from "node:os";
import { type Duplex } from "node:stream";
import { type WebSocket } from "ws";
import { z } from "zod";
import { hashOf, isShort, passTo, paths, random } from "../../relay/wire.ts";
import { type RelayAnswer, type RelayKind } from "../../shared/schema/relay.ts";
import { Refusal } from "../refusal.ts";
import { framesOf, type Ending, type Framed } from "./frames.ts";
import { linkOf } from "./link.ts";
import { readLine, request, writeLine } from "./pairing.ts";
import { createRetry } from "./retry.ts";
import { identityOf, secureAsDucky } from "./secure.ts";
import { keyFor, openStore, pairingsLimit, type Pairing } from "./store.ts";
import { listenFor, usualTimes, type Times } from "./times.ts";
import { NotOpen, openSocket, openTunnel } from "./tunnel.ts";

// A connection of a paired computer whose key was checked. Nothing is sent again by itself.
export type Checked = {
  pairing: { id: string; name: string; kind: RelayKind };
  // Bytes in order, or it is destroyed.
  stream: Duplex;
  // Never rejects.
  ended: Promise<Ending>;
  end(): void;
};

type Listener = (connection: Checked) => void;

// The link that waits. It is only in memory, so a restart ends it.
type Offer = {
  kind: RelayKind;
  id: string;
  secret: string;
  door: string;
  expiresAt: number;
  timer: NodeJS.Timeout;
  // The computers that use it now.
  here: Set<Framed>;
};

type Caller = { secret: string } & ({ offer: Offer } | { pairing: Pairing });

const uncheckedLimit = 8;
const callMessage = z.object({ call: z.string().refine(isShort) });

export function openRelay({
  dbPath,
  note,
  times: changed,
}: {
  dbPath?: string;
  note: (text: string) => void;
  times?: Partial<Times>;
}) {
  const times = { ...usualTimes, ...changed };
  const store = openStore(dbPath);
  const listeners = new Map<RelayKind, Listener>();
  // By the ID of the pairing.
  const here = new Map<string, { checked: Checked; framed: Framed }>();
  let offer: Offer | undefined;
  // The door of the link that was just used, until its computer has the answer.
  const leaving = new Set<string>();
  let unchecked = 0;
  let control: { sendDoors(): void; stop(): void } | undefined;
  let shown: Pick<RelayAnswer, "state" | "since" | "reason"> = {
    state: store.isReadable ? "off" : "unreadable",
  };

  const keyAt = (url: string) => keyFor(store.now().key, url);
  // How the relay there knows this Ducky.
  const addressAt = (url: string) => hashOf(keyAt(url));

  const pairingOf = (id: string) =>
    store.now().pairings.find((p) => p.id === id);

  // The hashes of the doors that let a computer call.
  const doors = () => [
    ...store.now().pairings.map((p) => p.doorHash),
    ...[...leaving, ...(offer ? [offer.door] : [])].map(hashOf),
  ];

  function endOffer() {
    if (!offer) return;
    const { here, timer } = offer;
    clearTimeout(timer);
    offer = undefined;
    for (const framed of here) framed.cut("closed");
    control?.sendDoors();
  }

  function find(identity: string): Caller | undefined {
    if (offer && identity === identityOf("link", offer.id))
      return Date.now() < offer.expiresAt
        ? { secret: offer.secret, offer }
        : undefined;
    const pairing = store
      .now()
      .pairings.find((p) => identity === identityOf("pairing", p.id));
    return pairing && { secret: pairing.secret, pairing };
  }

  // Never throws, because the connection works without it.
  function saveTime(ids: string[]) {
    const lastAt = new Date().toISOString();
    if (!ids.some(pairingOf)) return;
    try {
      store.change((now) => ({
        ...now,
        pairings: now.pairings.map((p) =>
          ids.includes(p.id) ? { ...p, lastAt } : p,
        ),
      }));
    } catch {
      note("The relay: the time of a paired computer was not saved.");
    }
  }
  const notes = setInterval(() => saveTime([...here.keys()]), times.noted);

  function welcome({ id, name, kind }: Pairing, framed: Framed) {
    here.get(id)?.framed.cut("replaced");
    const checked: Checked = {
      ...{ pairing: { id, name, kind }, stream: framed.stream },
      ...{ ended: framed.ended, end: framed.end },
    };
    here.set(id, { checked, framed });
    saveTime([id]);
    void framed.ended.then(() => {
      if (here.get(id)?.framed !== framed) return;
      here.delete(id);
      saveTime([id]);
    });
    listeners.get(kind)?.(checked);
  }

  // Pairs the computer that has the link, if it is the first one.
  async function pair(mine: Offer, framed: Framed) {
    mine.here.add(framed);
    void framed.ended.then(() => mine.here.delete(framed));
    const { stream } = framed;
    writeLine(stream, {
      ducky: hostname().replace(/\.local$/, ""),
      kind: mine.kind,
    });
    const asked = await readLine(stream, request).catch(() => undefined);
    const ok = !!asked && add(mine, asked);
    if (!ok) {
      writeLine(stream, { ok });
      return framed.end();
    }
    // The relay ends the calls of a door that is gone, so this one stays until the computer
    // has its answer.
    mine.here.delete(framed);
    leaving.add(mine.door);
    endOffer();
    writeLine(stream, { ok });
    stream.resume();
    const limit = setTimeout(framed.end, times.goodbye);
    await framed.ended;
    clearTimeout(limit);
    leaving.delete(mine.door);
    control?.sendDoors();
  }

  // Nothing waits in here, so two computers cannot both use the link.
  function add(mine: Offer, asked: z.infer<typeof request>) {
    const { pairings } = store.now();
    if (
      offer !== mine ||
      Date.now() >= mine.expiresAt ||
      pairings.length >= pairingsLimit ||
      pairings.some((p) => p.id === asked.id || p.doorHash === asked.doorHash)
    )
      return false;
    const pairedAt = new Date().toISOString();
    try {
      store.change((now) => ({
        ...now,
        pairings: [...now.pairings, { ...asked, kind: mine.kind, pairedAt }],
      }));
      return true;
    } catch {
      note("The relay: a new computer was not saved, so it is not paired.");
      return false;
    }
  }

  async function answer(url: string, call: string, isStopped: () => boolean) {
    if (unchecked >= uncheckedLimit) return;
    unchecked++;
    const to = { url, path: paths.answer + call, token: keyAt(url) };
    const tunnel = openTunnel(to, times.attempt);
    const limit = setTimeout(tunnel.cut, times.check);
    try {
      const raw = await tunnel.result;
      const { socket, found } = await secureAsDucky(raw, find);
      if (isStopped()) return void raw.destroy();
      const framed = framesOf(socket, raw, times);
      if ("offer" in found) void pair(found.offer, framed);
      else welcome(found.pairing, framed);
    } catch {
      // The relay or a computer without a key. The computer tries again.
    } finally {
      clearTimeout(limit);
      unchecked--;
    }
  }

  // Keeps one connection to this relay, and tries again until `stop`.
  function connect(url: string) {
    const retry = createRetry(times);
    let isStopped = false;
    let timer: NodeJS.Timeout | undefined;
    let cut = () => {};
    let ready: WebSocket | undefined;
    let noted = "";
    const show = (state: "ready" | "away", reason?: RelayAnswer["reason"]) => {
      const since =
        shown.state === state ? shown.since : new Date().toISOString();
      shown = { state, since, reason };
      const text = state === "ready" ? "answers" : `does not answer: ${reason}`;
      if (text !== noted) note(`The relay ${text}.`);
      noted = text;
    };
    const sendDoors = () => {
      if (ready) passTo(ready, JSON.stringify({ doors: doors() }));
    };

    function opened(ws: WebSocket) {
      const ear = listenFor(times);
      ready = ws;
      retry.opened();
      show("ready");
      sendDoors();
      const beats = setInterval(() => ws.ping(), times.beat);
      const looks = setInterval(() => {
        if (ear.isLost()) ws.terminate();
      }, times.look);
      ws.on("pong", ear.heard);
      ws.on("message", (data) => {
        ear.heard();
        try {
          const { call } = callMessage.parse(JSON.parse(String(data)));
          void answer(url, call, () => isStopped);
        } catch {
          ws.terminate();
        }
      });
      ws.on("close", () => {
        clearInterval(beats);
        clearInterval(looks);
        ready = undefined;
        again("unreachable");
      });
    }

    function again(reason: RelayAnswer["reason"]) {
      if (isStopped) return;
      show("away", reason);
      timer = setTimeout(attempt, retry.next());
    }

    function attempt() {
      const socket = openSocket(
        { url, path: paths.ducky, token: keyAt(url) },
        times.attempt,
        opened,
      );
      cut = socket.cut;
      socket.result.catch((error) =>
        again(error instanceof NotOpen ? error.reason : "other"),
      );
    }

    shown = { state: "connecting", since: new Date().toISOString() };
    attempt();
    return {
      sendDoors,
      stop() {
        isStopped = true;
        clearTimeout(timer);
        cut();
      },
    };
  }

  function stop() {
    endOffer();
    for (const { framed } of here.values()) framed.cut("closed");
    control?.stop();
    control = undefined;
  }

  function begin() {
    const { url } = store.now();
    if (url && store.isReadable) control = connect(url);
    else if (store.isReadable) shown = { state: "off" };
  }

  function needFile() {
    if (!store.isReadable)
      throw new Refusal(
        409,
        "Ducky cannot read its file of the relay. The user guide says what to do.",
      );
  }

  begin();
  return {
    look(): Omit<RelayAnswer, "csrf"> {
      const { url, pairings } = store.now();
      return {
        url,
        allow: url ? "RELAY_ALLOW=" + addressAt(url) : "",
        ...shown,
        // One that the disk still has can be removed again.
        pairings: [...pairings, ...store.unsaved()].map((p) => ({
          ...{ id: p.id, name: p.name, kind: p.kind },
          ...{ pairedAt: p.pairedAt, lastAt: p.lastAt, isHere: here.has(p.id) },
        })),
      };
    },
    // Without an address, there is no relay any more. The pairings stay.
    use(url: string | null) {
      needFile();
      if (url === (store.now().url ?? null)) return;
      store.change(({ url: _, ...now }) => ({ ...now, ...(url && { url }) }));
      stop();
      begin();
    },
    // A new link takes the place of the one before.
    offer(kind: RelayKind) {
      needFile();
      const { url, pairings } = store.now();
      if (!url) throw new Refusal(409, "Choose a relay in Settings first.");
      if (pairings.length >= pairingsLimit)
        throw new Refusal(
          409,
          `${pairingsLimit} computers are paired. Remove one in Settings first.`,
        );
      endOffer();
      const expiresAt = Date.now() + times.link;
      offer = {
        ...{ kind, expiresAt, here: new Set<Framed>() },
        ...{ id: random(16), secret: random(32), door: random(16) },
        timer: setTimeout(endOffer, times.link),
      };
      control?.sendDoors();
      return {
        link: linkOf({ ...offer, url, address: addressAt(url) }),
        expiresAt: new Date(expiresAt).toISOString(),
      };
    },
    // It cannot come back, also when the disk is full.
    remove(id: string) {
      needFile();
      store.forget(id);
      if (!store.unsaved().some((p) => p.id === id)) return;
      here.get(id)?.framed.cut("removed");
      here.delete(id);
      control?.sendDoors();
      try {
        store.save();
      } catch {
        throw new Refusal(
          500,
          "This computer is refused now, but Ducky could not save it. Free some disk space and remove it again.",
        );
      }
    },
    // Gives each connection of this kind, also those that are already there. The kind comes
    // from the file of Ducky, never from the computer.
    listen(kind: RelayKind, listener: Listener) {
      if (listeners.has(kind)) throw Error(`Something listens to ${kind}.`);
      listeners.set(kind, listener);
      for (const { checked } of here.values())
        if (checked.pairing.kind === kind) listener(checked);
      return () => {
        if (listeners.get(kind) === listener) listeners.delete(kind);
      };
    },
    close() {
      stop();
      clearInterval(notes);
    },
  };
}

export type Relay = ReturnType<typeof openRelay>;
