// The key of this Ducky for the relay, and the paired computers. They are in a file beside
// the database and not in it: a backup that is restored must not bring a removed one back.
import { z } from "zod";
import { hashOf, random } from "../../relay/wire.ts";
import { computerName } from "../../shared/schema/computers.ts";
import { pairingId, relayKind, relayUrl } from "../../shared/schema/relay.ts";
import { openSettings } from "../storage/settings.ts";
import { long } from "./pairing.ts";

export const pairingsLimit = 32;

const pairing = z.looseObject({
  id: pairingId,
  name: computerName,
  kind: relayKind,
  secret: long,
  doorHash: long,
  pairedAt: z.iso.datetime(),
  lastAt: z.iso.datetime().optional(),
});

export type Pairing = z.infer<typeof pairing>;

const saved = z.looseObject({
  // The origin of the relay. Absent when it is off.
  url: relayUrl.optional(),
  key: long,
  pairings: z.array(pairing).max(pairingsLimit),
});

type Saved = z.infer<typeof saved>;

const fileOf = (dbPath: string) =>
  dbPath.replace(/(\.sqlite)?$/, "-relay.json");

// Without a path, it is only in memory.
export function openStore(dbPath?: string) {
  const file = openSettings(dbPath && fileOf(dbPath));
  let isReadable = true;
  // The removed ones that the disk can still have.
  let unsaved: Pairing[] = [];
  let now: Saved = { key: random(32), pairings: [] };
  try {
    const { relay } = file.read();
    if (relay !== undefined) now = saved.parse(relay);
  } catch {
    isReadable = false;
  }
  function save() {
    file.change((old) => ({ ...old, relay: now }));
    unsaved = [];
  }
  return {
    // Nothing overwrites a file that cannot be read.
    isReadable,
    now: () => now,
    address: hashOf(now.key),
    // Nothing changes when the disk refuses it.
    change(edit: (now: Saved) => Saved) {
      const before = now;
      now = edit(now);
      try {
        save();
      } catch (error) {
        now = before;
        throw error;
      }
    },
    unsaved: () => unsaved,
    // It is gone at once, also when `save` then throws because the disk still has it.
    forget(id: string) {
      const isIt = (p: Pairing) => p.id === id;
      unsaved = [...unsaved, ...now.pairings.filter(isIt)];
      now = { ...now, pairings: now.pairings.filter((p) => !isIt(p)) };
    },
    save,
  };
}

export type Store = ReturnType<typeof openStore>;
