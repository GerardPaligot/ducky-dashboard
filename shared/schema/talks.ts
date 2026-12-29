import { z } from "zod";
import { resourceId, text } from "./basics.ts";
import { verdict, words } from "./checks.ts";
import { taskId } from "./tasks.ts";
import { orchestratorId } from "./tools.ts";

// The conversation of a task with the Chief of Staff.

const at = z.iso.datetime();

// What it can do in its task, when the owner asks for it there.
export const talkDeed = z.enum([
  // Writes to the agent that wrote the code, or to the one that is blocked.
  "send",
  // Starts another final check.
  "check",
  // Replaces its last answer, for the same commit.
  "answer",
  // Starts again a step that failed.
  "again",
  "resume",
  "stop",
]);

export type TalkDeed = z.infer<typeof talkDeed>;

// A word that the agent chooses for each action. The same one again changes nothing.
const once = text.regex(/^[A-Za-z0-9_-]{1,64}$/);

// What its agent sends to Ducky.
export const talkRequest = z.discriminatedUnion("do", [
  z.strictObject({ do: z.literal("send"), once, message: words }),
  // `message` is for the check.
  z.strictObject({ do: z.literal("check"), once, message: words.optional() }),
  z.strictObject({ do: z.literal("answer"), once, answer: verdict }),
  z.strictObject({ do: z.literal("again"), once }),
  z.strictObject({ do: z.literal("resume"), once }),
  z.strictObject({ do: z.literal("stop"), once }),
]);

export type TalkRequest = z.infer<typeof talkRequest>;

// One action that Ducky did.
export const talkAction = z.object({
  at,
  do: talkDeed,
  once: text,
  // What it wrote, or the reason of its answer.
  text: text.optional(),
  // Only for a new answer.
  answer: z.enum(["merge", "back"]).optional(),
});

export type TalkAction = z.infer<typeof talkAction>;

// The teammate and the tool that the owner approved for the conversation of a work, with its
// final check. The settings of the teammate can have changed since.
export const approvedChief = z.object({
  botId: z.uuid().optional(),
  orchestrator: orchestratorId,
});

export const talk = z.object({
  // The launch of its agent, which is the proof that it started.
  id: z.uuid(),
  // The launch of the agent that writes the code. It is also the ID of the workflow, if the
  // task has one.
  work: z.uuid(),
  projectId: z.uuid(),
  taskId: taskId.optional(),
  title: text,
  orchestrator: orchestratorId,
  // Its work follows the workflow of the project, which can be forgotten since.
  workflow: z.literal(true).optional(),
  at,
  // Why it took the place of an earlier one.
  after: text.optional(),
  // Without a workflow, only the code service says that the work was merged. Ducky saw
  // it.
  merged: z.literal(true).optional(),
  // Why its agent did not start. Ducky tries again when it needs the conversation.
  failed: text.optional(),
  actions: z.array(talkAction),
});

export type Talk = z.infer<typeof talk>;

// What a page shows of the last conversation of a task.
export const shownTalk = talk
  .pick({
    ...{ id: true, work: true, projectId: true, taskId: true },
    ...{ orchestrator: true, at: true, after: true },
  })
  .extend({
    // Absent while nobody knows it.
    agentId: resourceId.optional(),
    state: z.discriminatedUnion("kind", [
      // Something holds back its start, such as a limit. Ducky tries again by itself.
      z.object({ kind: z.literal("waiting") }),
      // It started, and its tool does not list it yet.
      z.object({ kind: z.literal("starting") }),
      // It waits for the owner or for Ducky.
      z.object({ kind: z.literal("open") }),
      // `for` says who began its turn. "permission" when it waits for one.
      z.object({
        kind: z.literal("working"),
        for: z.enum(["ducky", "you", "permission"]),
      }),
      z.object({ kind: z.literal("failed"), reason: text }),
      // The tool answered without it.
      z.object({ kind: z.literal("gone") }),
      z.object({ kind: z.literal("unchecked"), reason: text }),
      // The task is over. The owner can still read it in its tool.
      z.object({ kind: z.literal("over") }),
    ]),
    // Of every conversation of the task, the oldest first.
    actions: z.array(talkAction.omit({ once: true })),
  });

export type ShownTalk = z.infer<typeof shownTalk>;

// The owner starts one from the task. `replaces` is the one that the page showed.
export const talkStart = z.strictObject({
  work: z.uuid(),
  id: z.uuid(),
  replaces: z.uuid().optional(),
});

export type TalkStart = z.infer<typeof talkStart>;
