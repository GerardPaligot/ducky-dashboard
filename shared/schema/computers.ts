import { z } from "zod";
import { computerId } from "../places.ts";
import { id, pairingId, resourceId, text } from "./basics.ts";
import { agentServices, toolOf } from "../../services/index.ts";
import { orchestratorId, type OrchestratorId } from "./tools.ts";

// The name of a host in the SSH settings of the owner, or an account on one. It begins with
// no `-`, so `ssh` never takes it for an option.
export const sshName = text.regex(/^[A-Za-z0-9][A-Za-z0-9._@-]{0,127}$/);

// For a computer that never had SSH. The version before this one needs a name, and this one
// never resolves.
export const noSsh = "joined.invalid";

export const computerName = text
  .trim()
  .min(1)
  .max(40)
  .regex(/^[^\p{Cc}]+$/u);

// A tool that could have a pairing, without one. It is not "local", because the version before
// this one would then ask the tool of this Mac.
export const onlyThere = "there";

// What the owner said about one, in settings.json.
export const savedComputer = z.object({
  id: computerId,
  name: computerName,
  ssh: sshName,
  on: z.boolean(),
  // Its pairing through the relay. When it is there, Ducky never uses SSH.
  pairing: pairingId.optional(),
  // `onlyThere`, or the ID of its pairing in Orca, which only opens windows from here.
  orca: id.optional(),
  // Ducky uses the Paseo of that computer.
  paseo: z.literal(true).optional(),
});

export type SavedComputer = z.infer<typeof savedComputer>;

type Connection = Pick<SavedComputer, "pairing"> & { ssh?: string };

export const wayName = ({ pairing }: Connection) => (pairing ? "Relay" : "SSH");

export const sameWay = (a: Connection, b: Connection) =>
  a.pairing === b.pairing && (!!a.pairing || a.ssh === b.ssh);

export type UsedTools = Pick<SavedComputer, "orca" | "paseo">;

const usesOf = (computer: UsedTools) =>
  Object.entries(computer).flatMap(([key, use]) => {
    const tool = use && agentServices().find((s) => s.id === key);
    return tool ? [{ tool, use }] : [];
  });

// What the owner allows by turning one on.
export const computerAllows = (name: string) =>
  `When it is on, agents work there with the files, the accounts and the commands of your account on ${name}. They get your tasks, and a key for their answers to Ducky.`;

// Only the choices of the tools, from a computer that has more.
export const usedTools = (computer: UsedTools): UsedTools =>
  Object.fromEntries(usesOf(computer).map(({ tool, use }) => [tool.id, use]));

// The agent tools that Ducky uses there, by their IDs.
export const toolsOn = (computer: UsedTools): OrchestratorId[] => {
  const used = usesOf(computer).map(({ tool }) => tool.id);
  return orchestratorId.options.filter((id) => used.includes(id));
};

// Whether a tool can have a pairing there, which its app on this Mac makes.
export const isPaired = (tool: OrchestratorId) => !!toolOf(tool).paired;

// The tools of this computer with another choice for one: `true`, or its pairing. It gives
// nothing else of the computer, because the service refuses what a request does not have.
export const withTool = (
  computer: UsedTools,
  tool: OrchestratorId,
  use?: string | true,
): UsedTools => ({ ...usedTools(computer), [tool]: use });

// How the app of a tool on this Mac shows what is there. Undefined when it cannot.
export const pairingOf = (computer: UsedTools): string | undefined =>
  usesOf(computer)
    .filter(({ tool }) => tool.paired)
    .map(({ use }) => String(use))
    .filter((use) => use !== onlyThere)[0];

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
      // Absent for a paired device, and for a computer that never had one.
      ssh: sshName.optional(),
      state: z.enum(["off", "connecting", ...computerState.options]),
      reason: text.optional(),
      slow: slow.optional(),
      items: z.array(checkItem).optional(),
    }),
  ),
  // The pairings of Orca that no computer has yet.
  pairings: z.array(z.object({ id, name: text })),
  // The computers that joined to run agents and that Ducky does not use yet.
  joined: z.array(
    z.object({ pairing: pairingId, name: computerName, isHere: z.boolean() }),
  ),
  // Why some can be missing.
  problem: text.optional(),
});

export type ComputerList = z.infer<typeof computerList>;

export const computerRequest = z
  .strictObject({
    id: computerId.optional(),
    name: computerName,
    ssh: sshName.optional(),
    pairing: pairingId.optional(),
    on: z.boolean(),
    orca: id.optional(),
    paseo: z.literal(true).optional(),
  })
  .refine(({ pairing, ssh }) => pairing || ssh)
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
