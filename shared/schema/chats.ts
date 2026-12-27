import { z } from "zod";
import { accountId } from "./accounts.ts";
import { resourceId, text } from "./basics.ts";
import {
  instructionLimit,
  instructions,
  launchedBot,
  launchSettings,
  promptLimit,
} from "./launch.ts";
import { orchestratorId } from "./tools.ts";

// One conversation of a project. Each teammate has at most one there. Its agent has the
// project in `chat`.
export const chat = z.object({
  // A new one for each start and each link.
  id: z.uuid(),
  projectId: text,
  // Its teammate, also one that was deleted since. Absent for one that the owner linked
  // without a teammate, and a project has at most one of those too.
  botId: z.uuid().optional(),
  // Absent while nobody knows if it started.
  agentId: text.optional(),
  orchestrator: orchestratorId,
  state: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("open") }),
    // It started, and its tool does not list it yet.
    z.object({ kind: z.literal("starting") }),
    // Nobody knows if it started. Ducky does not start another one by itself.
    z.object({ kind: z.literal("unconfirmed") }),
    // The tool did not answer. The agent can still be listed, as it was before.
    z.object({ kind: z.literal("unchecked"), reason: text }),
    // The tool answered without it, so it was archived or deleted there.
    z.object({ kind: z.literal("gone") }),
  ]),
});

export type Chat = z.infer<typeof chat>;

const next = {
  id: z.uuid(),
  projectId: z.uuid(),
  // The conversation whose place this one takes, as the page showed it: that of the same
  // teammate, or the one without a teammate. Ducky refuses the change if the teammate has
  // another one now, so two devices never start two.
  replaces: z.uuid().optional(),
};

export const chatRequest = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("start"),
    ...next,
    orchestrator: orchestratorId,
    ...launchSettings.shape,
    account: accountId.optional(),
    bot: launchedBot,
    // The first question. Empty when the owner has none.
    instructions: instructions.max(instructionLimit.project),
    prompt: text.min(1).max(promptLimit.project),
  }),
  z.strictObject({
    type: z.literal("link"),
    ...next,
    agentId: resourceId,
    // The teammate that the conversation gets.
    botId: z.uuid().optional(),
  }),
  z.strictObject({
    type: z.literal("unlink"),
    id: z.uuid(),
    projectId: z.uuid(),
  }),
  // Gives it the name of its teammate in its tool, in place of any other name.
  z.strictObject({
    type: z.literal("name"),
    id: z.uuid(),
    projectId: z.uuid(),
  }),
]);

export type ChatRequest = z.infer<typeof chatRequest>;

export type ChatStart = Extract<ChatRequest, { type: "start" }>;
