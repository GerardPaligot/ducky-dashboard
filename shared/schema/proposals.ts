import { z } from "zod";
import { text } from "./basics.ts";
import { queue } from "./limits.ts";

const at = z.iso.datetime();

// Where the work of an agent is that proposes something to the owner. `refused` is what the
// owner refused before, as its store keeps it.
export const proposalState = <Refused extends z.ZodType>(refused: Refused) =>
  z.discriminatedUnion("kind", [
    // Only one that starts without a click waits, for a place or for its account.
    z.object({
      kind: z.literal("waiting"),
      queue: queue.optional(),
      note: text.optional(),
    }),
    z.object({ kind: z.literal("working") }),
    z.object({ kind: z.literal("stopped"), at, reason: text }),
    // The owner decides.
    z.object({ kind: z.literal("proposed"), at }),
    // Nothing was worth a proposal.
    z.object({ kind: z.literal("empty"), at }),
    // An agent writes what the owner accepted. `launch` is its request ID.
    // `refused` is what Apply forgot, for when the owner sees the proposals again.
    z.object({
      ...{ kind: z.literal("applied"), at, launch: z.uuid() },
      refused: z.array(refused).optional(),
    }),
    // `launch` is the one that wrote what the owner accepted, if there was one.
    z.object({ kind: z.literal("closed"), at, launch: z.uuid().optional() }),
  ]);

export type ProposalState<Refused = unknown> = z.infer<
  ReturnType<typeof proposalState<z.ZodType<Refused>>>
>;
