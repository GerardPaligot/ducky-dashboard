import { z } from "zod";
import { computerId } from "../places.ts";
import { id, resourceId, text } from "./basics.ts";
import { agentServices, toolOf } from "../../services/index.ts";
import { orchestratorId, type OrchestratorId } from "./tools.ts";

// The name of a host in the SSH settings of the owner, or an account on one. It begins with
// no `-`, so `ssh` never takes it for an option.
export const sshName = text.regex(/^[A-Za-z0-9][A-Za-z0-9._@-]{0,127}$/);

export const computerName = text
  .trim()
  .min(1)
  .max(40)
  .regex(/^[^\p{Cc}]+$/u);

// What the owner said about one, in settings.json.
export const savedComputer = z.object({
  id: computerId,
  name: computerName,
  ssh: sshName,
  on: z.boolean(),
  // The ID of its pairing in Orca.
  orca: id.optional(),
  // Ducky uses the Paseo of that computer.
  paseo: z.literal(true).optional(),
});

export type SavedComputer = z.infer<typeof savedComputer>;

export type UsedTools = Pick<SavedComputer, "orca" | "paseo">;

const usesOf = (computer: UsedTools) =>
  Object.entries(computer).flatMap(([key, use]) => {
    const tool = use && agentServices().find((s) => s.id === key);
    return tool ? [{ tool, use }] : [];
  });

// Only the choices of the tools, from a computer that has more.
export const usedTools = (computer: UsedTools): UsedTools =>
  Object.fromEntries(usesOf(computer).map(({ tool, use }) => [tool.id, use]));

// The agent tools that Ducky uses there, by their IDs.
export const toolsOn = (computer: UsedTools): OrchestratorId[] => {
  const used = usesOf(computer).map(({ tool }) => tool.id);
  return orchestratorId.options.filter((id) => used.includes(id));
};

// Whether a tool needs a pairing there, which its app on this Mac makes.
export const isPaired = (tool: OrchestratorId) => !!toolOf(tool).paired;

// The same computer with another choice for one of its tools: `true`, or its pairing.
export const withTool = <C extends UsedTools>(
  computer: C,
  tool: OrchestratorId,
  use?: string | true,
): C => ({ ...computer, [tool]: use });

// How a tool of this Mac reaches it, for one that needs that.
export const pairingOf = (computer: UsedTools): string | undefined =>
  usesOf(computer)
    .filter(({ tool }) => tool.paired)
    .map(({ use }) => String(use))[0];

// `missing` when it answers but cannot run what Ducky needs there.
export const computerState = z.enum(["ready", "away", "missing"]);

// One of its agent tools is late. `readAt` is the time of its last list.
const slow = z.object({ readAt: z.iso.datetime().optional() });

// A computer that is on, as every page needs it.
export const shownComputer = z.object({
  id: computerId,
  name: computerName,
  state: computerState,
  reason: text.optional(),
  // When Ducky last read its agents.
  readAt: z.iso.datetime().optional(),
  awaySince: z.iso.datetime().optional(),
  slow: slow.optional(),
  tools: z.array(orchestratorId),
});

export type ShownComputer = z.infer<typeof shownComputer>;

export const checkItem = z.object({
  what: text,
  ok: z.boolean(),
  help: text.optional(),
});

export type CheckItem = z.infer<typeof checkItem>;

export const computerCheck = z.object({ items: z.array(checkItem) });

export const computerList = z.object({
  computers: z.array(
    savedComputer.extend({
      // Absent for a paired device.
      ssh: sshName.optional(),
      state: z.enum(["off", "connecting", ...computerState.options]),
      reason: text.optional(),
      slow: slow.optional(),
      items: z.array(checkItem).optional(),
    }),
  ),
  // The pairings of Orca that no computer has yet.
  pairings: z.array(z.object({ id, name: text })),
  // Why some can be missing.
  problem: text.optional(),
});

export type ComputerList = z.infer<typeof computerList>;

export const computerRequest = z
  .strictObject({
    id: computerId.optional(),
    name: computerName,
    ssh: sshName,
    on: z.boolean(),
    orca: id.optional(),
    paseo: z.literal(true).optional(),
  })
  .refine((computer) => !computer.on || toolsOn(computer).length > 0);

export type ComputerRequest = z.infer<typeof computerRequest>;

export const computerCheckRequest = z.strictObject({ id: computerId });

export const cloneRequest = z.strictObject({
  projectId: z.uuid(),
  computer: computerId,
  // A clone that is there already, such as `~/app`. Without it, Ducky makes one.
  folder: text.min(1).max(4096).optional(),
});

export type CloneRequest = z.infer<typeof cloneRequest>;

export const runsOnRequest = z.strictObject({
  sourceId: resourceId,
  // Absent for this Mac.
  computer: computerId.optional(),
});

export type RunsOnRequest = z.infer<typeof runsOnRequest>;

// The folder of a project on another computer. `home` is the first folder of the project,
// which stays the key of its settings.
export const checkout = z.object({
  home: resourceId,
  computer: computerId,
  root: resourceId,
  workspaceId: resourceId,
  // The project runs there.
  runs: z.boolean(),
});

export type Checkout = z.infer<typeof checkout>;

// The same for a page, with the name of the computer, which can be off.
export const shownCheckout = checkout
  .pick({ home: true, computer: true, root: true, runs: true })
  .extend({ name: text });

export type ShownCheckout = z.infer<typeof shownCheckout>;
