import { backText } from "../../../shared/blocked.ts";
import { type Activity } from "../../../shared/schema/activity.ts";
import { type Answering, type Block } from "../../../shared/schema/blocks.ts";
import { type ShownStep } from "../../../shared/schema/roadmaps.ts";
import {
  type RunState,
  type ShownRun,
} from "../../../shared/schema/workflows.ts";
import { runItem } from "../../../shared/workflows-words.ts";
import { ago } from "./basics.ts";
import { chief, project, source, spaceQuestion, stepOf } from "./roadmaps.ts";

// Two agents of the plan of the plants that ended their turn too early. The Chief of Staff
// answered the first one. The second one has three questions, and one is for the owner. The
// other projects do as their team, which nobody changed.
export const answering: Answering = { sourceId: source.id, by: "lead" };

const run = (
  { botId, launchId, taskId, title }: ShownStep,
  minutes: number,
  state: RunState,
  block: Omit<Block, "id" | "agentId" | "updatedAt" | "at" | "step" | "why">,
): ShownRun => ({
  ...{ id: launchId, projectId: project.id, taskId, title, botId },
  ...{ createdAt: ago(minutes + 60), state },
  steps: [
    { id: "code", by: botId, requestId: launchId },
    { id: "open", by: "author", requestId: crypto.randomUUID() },
    {
      ...{ id: "final", by: chief.id, use: "final-checker" },
      requestId: crypto.randomUUID(),
    },
  ],
  blocks: [
    {
      ...{ id: crypto.randomUUID(), step: "code", ...block },
      ...{ agentId: "demo-" + launchId, updatedAt: ago(minutes) },
      at: ago(minutes),
      why: "The agent has no work to send. Read its answer, or open the pull request.",
    },
  ],
});

export const runs = [
  run(
    stepOf("weather"),
    9,
    { kind: "waiting", step: "code" },
    {
      said: "The code is ready, but **one test fails** in half of the runs. It reads the time of the computer, and I did not change it.\n\nMust I run the tests again, or change that test?",
      answer: {
        at: ago(6),
        answers: [
          {
            answer: "answer",
            question: "Must it run the tests again, or change that test?",
            message:
              "Run the tests again, up to three times. Do not change that test: it has its own issue. Then commit your work.",
            reason:
              "The rules of the project say that this test fails at random, and what to do then.",
          },
        ],
      },
      events: [
        {
          ...{ kind: "sent", at: ago(5), by: "lead" },
          text: "Run the tests again, up to three times. Do not change that test: it has its own issue. Then commit your work.",
          requestId: crypto.randomUUID(),
        },
      ],
    },
  ),
  run(
    stepOf("space"),
    14,
    { kind: "waiting", step: "open", note: spaceQuestion, you: true },
    {
      said: "Two ways can save space, and I need three answers before I start:\n\n1. How large can a **smaller copy** of a photo be? I recommend 1600 pixels.\n2. Can I **delete** the photos that are older than one year?\n3. Is a test on a real phone necessary?",
      answer: {
        at: ago(10),
        answers: [
          {
            answer: "answer",
            question: "How large can the smaller copy of a photo be?",
            message: "1600 pixels on the long side.",
            reason:
              "The page of a plant never shows a photo larger, and it is easy to change later.",
          },
          {
            ...{ answer: "ask", because: "loss", question: spaceQuestion },
            message: "Keep every photo, and store a smaller copy of each one.",
            reason:
              "It deletes stored photos for good, and neither the task nor the plan allows it.",
          },
          {
            answer: "answer",
            question: "Is a test on a real phone necessary?",
            message: "No. The emulator is enough.",
            reason: "The plan says that the emulator is enough for this step.",
          },
        ],
      },
      // The owner chose Resume, and its agent still did nothing.
      back: { times: 2, at: ago(4) },
      events: [{ kind: "asked", at: ago(4), reason: backText(2) }],
    },
  ),
];

const [, asking] = runs;

export const activity: Activity[] = [
  {
    ...{ id: 103, at: ago(10), kind: "workflow-asks" },
    ...{ item: runItem(asking.id), title: asking.title },
  },
];
