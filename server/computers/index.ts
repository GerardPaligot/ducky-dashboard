import { type Duplex } from "node:stream";
import { z } from "zod";
import { type ComputerId } from "../../shared/places.ts";
import {
  toolsOn,
  type SavedComputer,
  type ShownComputer,
} from "../../shared/schema/computers.ts";
import { type OrchestratorId } from "../../shared/schema/tools.ts";
import { createGit, type Git } from "../git.ts";
import { type Inventory } from "../orchestrators/inventory.ts";
import { type ComputerStates } from "../storage/computer-states.ts";
import { type OpenSettings } from "../storage/settings.ts";
import { ComputerAway } from "./away.ts";
import { createToolStates } from "./tool-states.ts";
import { reasonText } from "./words.ts";
import { createLink, type Events, type Link } from "./link.ts";
import { type Run } from "./run.ts";
import { slowLine, type SlowQuestion } from "./slow-log.ts";

// The other computers of the owner that are on, each with its connection. Nothing here asks a
// computer that is off.

export type Open = (computer: SavedComputer, events: Events) => Link;

const openLink: Open = ({ id, ssh }, events) => createLink(id, ssh, events);

// What a tool said last about each computer. A page shows it while the computer is away.
export type Last = { at: string; inventory: Inventory };

// It can be from another release, whose rows Ducky then does not show.
const rows = z.array(z.unknown());
const lastSaid = z.record(
  z.string(),
  z.object({
    at: z.iso.datetime(),
    inventory: z.looseObject({
      ...{ projects: rows, workspaces: rows, agents: rows, busy: rows },
    }),
  }),
);

type Listeners = {
  // The state of a computer is another one now.
  changed: (computer: SavedComputer, link: Link) => void;
  // An agent there reached Ducky.
  connected: (computer: ComputerId, stream: Duplex) => void;
};

export function openComputers(
  settings: OpenSettings,
  open: Open = openLink,
  gitOn = ({ disk, run }: Link): Git => createGit(run, disk),
  note: (text: string) => void = () => {},
) {
  type One = { saved: SavedComputer; link: Link; git: Git };
  const all = new Map<ComputerId, One>();
  const listeners: { [K in keyof Listeners]: Set<Listeners[K]> } = {
    changed: new Set(),
    connected: new Set(),
  };
  let isClosed = false;

  function start(saved: SavedComputer) {
    const link = open(saved, {
      changed() {
        const one = all.get(saved.id);
        if (one?.link !== link) return;
        for (const listener of listeners.changed) listener(one.saved, link);
      },
      connected(stream) {
        if (all.get(saved.id)?.link !== link) return void stream.destroy();
        for (const listener of listeners.connected) listener(saved.id, stream);
      },
      slow: (question) => noteSlow(saved.id, question),
    });
    all.set(saved.id, { saved, link, git: gitOn(link) });
  }

  let lastSaved: SavedComputer[] = [];
  // Somebody can be changing the file now, which turns no computer off.
  const saved = () => {
    try {
      return (lastSaved = settings.read().computers ?? []);
    } catch {
      return lastSaved;
    }
  };

  // The log names a computer by its place in the list of the owner.
  function noteSlow(id: ComputerId, question: SlowQuestion) {
    const number = saved().findIndex((c) => c.id === id) + 1;
    if (number) note(slowLine(number, question));
  }

  // Opens and closes the connections, so that they are those of the settings.
  function follow() {
    if (isClosed) return;
    const on = saved().filter((c) => c.on);
    for (const [id, { link, saved }] of all) {
      const now = on.find((c) => c.id === id);
      if (now?.ssh === saved.ssh) continue;
      all.delete(id);
      link.close();
    }
    for (const computer of on) {
      const known = all.get(computer.id);
      // Another name, or another tool there, needs no new connection.
      if (known) known.saved = computer;
      else start(computer);
    }
  }

  const link = (id: ComputerId) => all.get(id)?.link;
  const last = new Map<ComputerId, Partial<Record<OrchestratorId, Last>>>();
  let states: ComputerStates | undefined;
  function lastOf(id: ComputerId) {
    if (!last.has(id)) {
      const kept = lastSaid.safeParse(states?.get(id)?.inventory);
      last.set(id, (kept.data ?? {}) as Partial<Record<OrchestratorId, Last>>);
    }
    return last.get(id)!;
  }
  // What the owner calls it, also when it is off.
  const nameOf = (id: ComputerId) =>
    saved().find((c) => c.id === id)?.name ?? "a computer that was removed";
  // The tools that do not answer, on a computer that perhaps does.
  const toolStates = createToolStates({
    lastAt: (tool, id) => lastOf(id)[tool]?.at,
    nameOf,
  });
  return {
    // Every computer of the settings, also one that is off.
    saved,
    follow,
    // Those that are on.
    on: () => [...all.values()].map(({ saved }) => saved),
    link,
    noteSlow,
    git: (id: ComputerId) => all.get(id)?.git,
    disk: (id: ComputerId) => link(id)?.disk,
    run(id: ComputerId): Run {
      const found = link(id);
      if (!found) throw new ComputerAway(id);
      return found.run;
    },
    // Since when its work can go on, because no limit counts while it does not answer. It is 0
    // for this Mac, and for a computer that is off.
    backAt(id: ComputerId | undefined) {
      const state = id && link(id)?.state();
      if (!state) return 0;
      return state.kind === "ready" ? Date.parse(state.since) : Date.now();
    },
    // Those that are on, for the pages.
    shown(): ShownComputer[] {
      return [...all.values()].map(({ saved, link }) => {
        const { kind, reason, since } = link.state();
        const tools = toolsOn(saved);
        const [readAt] = tools
          .flatMap((tool) => lastOf(saved.id)[tool]?.at ?? [])
          .sort()
          .reverse();
        // Ducky was perhaps started again while the computer was already away.
        const awaySince = readAt && readAt < since ? readAt : since;
        // What needs one of its tools waits too while that one is silent.
        const now = tools.map((tool) => ({
          ...{ tool, state: toolStates.of(tool, saved.id) },
        }));
        const [first] = now
          .flatMap(({ state }) => (state.kind === "silent" ? [state] : []))
          .sort((a, b) => Date.parse(a.since) - Date.parse(b.since));
        const slow = now.filter(({ state }) => state.kind === "slow");
        const [oldest] = slow
          .flatMap(({ tool }) => lastOf(saved.id)[tool]?.at ?? [])
          .sort();
        return {
          ...{ id: saved.id, name: saved.name, tools, readAt },
          // The first answer takes a moment, and until then nothing can work there.
          state: kind === "connecting" ? "away" : kind,
          ...(kind === "ready"
            ? {
                ...(first && { reason: first.reason, awaySince: first.since }),
                ...(slow.length && { slow: oldest ? { readAt: oldest } : {} }),
              }
            : {
                ...{ reason: reasonText(saved.name, reason) },
                ...(kind !== "connecting" && { awaySince }),
              }),
        };
      });
    },
    nameOf,
    tools: toolStates,
    lastOf: (tool: OrchestratorId, id: ComputerId) => lastOf(id)[tool],
    saveLast(
      tool: OrchestratorId,
      id: ComputerId,
      at: string,
      inventory: Inventory,
    ) {
      const known = lastOf(id);
      const isSame =
        JSON.stringify(known[tool]?.inventory) === JSON.stringify(inventory);
      known[tool] = { at, inventory };
      // A refresh of a page asks often, and the time alone is not worth a write each time.
      const saved = Date.parse(states?.get(id)?.at ?? "") || 0;
      if (!isSame || Date.now() - saved > 60_000) states?.save(id, at, known);
    },
    // The database opens after the connections.
    keepIn(store: ComputerStates) {
      states = store;
      last.clear();
    },
    listen<K extends keyof Listeners>(event: K, listener: Listeners[K]) {
      listeners[event].add(listener);
    },
    change(edit: (now: SavedComputer[]) => SavedComputer[]) {
      settings.change((now) => ({
        ...now,
        computers: edit(now.computers ?? []),
      }));
      follow();
    },
    close() {
      isClosed = true;
      for (const { link } of all.values()) link.close();
      all.clear();
    },
  };
}

export type Computers = ReturnType<typeof openComputers>;
