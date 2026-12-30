import {
  choicesFor,
  commentOf,
  evaluationOf,
  isOver,
  resultItem,
  seenAt,
  withClick,
} from "../../../shared/completions.ts";
import {
  type Completion,
  type CompletionEvent,
  type CompletionRequest,
} from "../../../shared/schema/completions.ts";
import { beginsWork } from "../../../shared/evaluations.ts";
import { type ApprovedLaunch } from "../../../shared/schema/launch.ts";
import { type Snapshot } from "../../../shared/schema/snapshot.ts";
import { ago } from "../data/basics.ts";
import { Refusal, type Call, type Route } from "../route.ts";
import { change, read } from "../state.ts";

const find = (id: string, { completions }: Snapshot) =>
  completions?.find((c) => c.id === id);

// Something happens after a while, unless the owner did something else first.
function later(
  id: string,
  seen: number,
  events: () => CompletionEvent[],
  more: (data: Snapshot) => Partial<Snapshot> = () => ({}),
) {
  setTimeout(
    () =>
      change((data) =>
        find(id, data)?.events.length === seen
          ? {
              ...data,
              completions: data.completions!.map((c) =>
                c.id === id ? { ...c, events: [...c.events, ...events()] } : c,
              ),
              ...more(data),
            }
          : data,
      ),
    4000,
  );
}

const working = (id: string, status: "running" | "done") => (data: Snapshot) =>
  data.agents.map((a) =>
    a.launchId === id ? { ...a, status, updatedAt: ago(0) } : a,
  );

function complete(id: string, seen: number, by: "ducky" | "you") {
  later(
    ...([id, seen] as const),
    () => [
      { kind: "closing", at: ago(0) },
      { kind: "completed", at: ago(0), by },
    ],
    (data) => {
      const { taskId, title } = find(id, data)!;
      return {
        tasks: data.tasks.map((t) =>
          t.id === taskId ? { ...t, completed: true } : t,
        ),
        ...(by === "ducky" && {
          activity: [
            {
              ...{ id: Date.now(), at: ago(0), kind: "task-completed", title },
              item: resultItem(id),
            },
            ...(data.activity ?? []),
          ],
        }),
      };
    },
  );
}

// The agent writes another result, and the check then says that it is complete.
function goOn(id: string, seen: number) {
  const requestId = crypto.randomUUID();
  change((data) => ({ ...data, agents: working(id, "running")(data) }));
  later(
    ...([id, seen] as const),
    () => {
      setTimeout(() => {
        later(id, seen + 2, () => {
          setTimeout(() => complete(id, seen + 3, "ducky"));
          return [
            {
              ...{ kind: "judged", at: ago(0), requestId, answer: "complete" },
              reason: "The new result has what was missing.",
            },
          ];
        });
      });
      return [
        {
          ...{ kind: "finished", at: ago(0) },
          result: "The answer of the owner is in the result now.",
        },
        { kind: "checking", at: ago(0), requestId, digest: "" },
      ];
    },
    (data) => ({ agents: working(id, "done")(data) }),
  );
}

// The Challenger found too little to decide about an idea that the owner wrote.
export function finishIdea({ requestId, projectId, taskId }: ApprovedLaunch) {
  const events: CompletionEvent[] = [
    {
      ...{ kind: "evaluated", at: ago(0), decision: "later" },
      reason: "The test data has too few examples to tell.",
      principles: { state: "none", note: "No principle is about this." },
      goal: { state: "none", note: "The goals of the project do not name it." },
      test: { state: "none", note: "3 examples, and the test needs 20." },
      proofs: [{ how: "read", what: "The test data has 3 examples." }],
      details: "Add 17 examples to the test data, then evaluate it again.",
    },
  ];
  change((data) => ({
    ...data,
    agents: working(requestId, "done")(data),
    completions: [
      ...(data.completions ?? []),
      {
        ...{ id: requestId, projectId, taskId: taskId!, createdAt: ago(0) },
        title: data.tasks.find((t) => t.id === taskId)?.title ?? "",
        ...{ events, comment: commentOf({ events }) },
      },
    ],
  }));
}

// New work takes the place of what a bot found out before.
export const replaced = (
  { completions }: Snapshot,
  launch: ApprovedLaunch,
): Snapshot["completions"] =>
  completions?.map((c) =>
    c.taskId === launch.taskId && beginsWork(launch) && !isOver(c)
      ? {
          ...c,
          events: [
            ...c.events,
            {
              ...{ kind: "over", at: ago(0) },
              reason: "Another agent began this task again.",
              chose: evaluationOf(c) && "start",
            },
          ],
        }
      : c,
  );

export const completions: Route[] = [
  {
    method: "GET",
    path: "/api/completions",
    answer({ query }): Completion {
      const known = find(query.get("id") ?? "", read());
      if (!known) throw new Refusal(404, "This result is no longer available.");
      return known;
    },
  },
  {
    method: "POST",
    path: "/api/completions",
    answer({ value }: Call<CompletionRequest>) {
      const known = find(value.id, read());
      if (
        !known ||
        isOver(known) ||
        value.at !== seenAt(known) ||
        !choicesFor(known)[value.type]
      )
        throw new Refusal(
          409,
          "This result changed. Refresh the page, then try again.",
        );
      const seen = known.events.length + 1;
      const saved = change((data) => ({
        ...data,
        completions: withClick(data.completions, value, ago(0)),
      }));
      if (value.type === "complete") complete(value.id, seen, "you");
      if (value.type === "send") goOn(value.id, seen);
      return saved;
    },
  },
];
