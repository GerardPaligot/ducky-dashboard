import { z } from "zod";
import { pairingId } from "./basics.ts";
import { computerName } from "./computers.ts";

// What a paired computer can do: use Ducky, or run its agents.
export const relayKind = z.enum(["use", "run"]);

export type RelayKind = z.infer<typeof relayKind>;

const isHere = ({ hostname }: URL) => hostname === "127.0.0.1";

// Only the origin. Without HTTPS, only on this computer, for the tests.
export const relayUrl = z
  .string()
  .max(300)
  .refine((text) => {
    if (!URL.canParse(text)) return false;
    const url = new URL(text);
    return (
      url.origin === text &&
      (url.protocol === "https:" || (url.protocol === "http:" && isHere(url)))
    );
  });

export { pairingId };

export const relayRequest = z.strictObject({ url: relayUrl.nullable() });
export const linkRequest = z.strictObject({ kind: relayKind });
export const removeRequest = z.strictObject({ id: pairingId });

export const relayReason = z.enum([
  "unreachable",
  "certificate",
  // The relay does not know this Ducky.
  "refused",
  "full",
  "other",
]);

export type RelayReason = z.infer<typeof relayReason>;

export const relayPairing = z.object({
  id: pairingId,
  name: computerName,
  kind: relayKind,
  pairedAt: z.iso.datetime(),
  lastAt: z.iso.datetime().optional(),
  isHere: z.boolean(),
});

export const relayAnswer = z.object({
  // The command needs it, as the page has it from the snapshot.
  csrf: z.string(),
  // Absent without a relay.
  url: relayUrl.optional(),
  // The line for the settings of the relay, which is another one for each address. Empty
  // without a relay.
  allow: z.string(),
  state: z.enum(["off", "connecting", "ready", "away", "unreadable"]),
  since: z.iso.datetime().optional(),
  reason: relayReason.optional(),
  pairings: z.array(relayPairing),
});

export type RelayAnswer = z.infer<typeof relayAnswer>;

export const linkAnswer = z.object({
  link: z.string(),
  expiresAt: z.iso.datetime(),
});
