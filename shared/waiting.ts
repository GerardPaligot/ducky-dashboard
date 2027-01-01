import { resultItem } from "./completions.ts";
import { type ComputerId } from "./places.ts";
import { designItem } from "./designs.ts";
import { gardenItem } from "./garden.ts";
import { lessonItem } from "./lessons.ts";
import { startKey } from "./own-bots.ts";
import { planItem } from "./plans.ts";
import { roadmapItem } from "./roadmaps.ts";
import { type Queue } from "./schema/limits.ts";
import { profileOf } from "./schema/profiles.ts";
import { type Snapshot } from "./schema/snapshot.ts";
import { splitItem, startsOf } from "./splits.ts";
import { runItem } from "./workflows-words.ts";

// Something that can last much longer than a limit of Ducky holds it back: its account is
// almost used, its tool is missing, or its computer does not answer. It then keeps nobody else
// waiting.
export const isHeldBack = (queue?: Queue) =>
  !!(queue?.account || queue?.tool || queue?.computer);

// The same for a state, whose agent can also work on a computer that does not answer.
export const isSuspended = (state: {
  kind: string;
  queue?: Queue;
  away?: ComputerId;
}) => state.kind === "waiting" && (isHeldBack(state.queue) || !!state.away);

// Every start that waits, with the item of its notification. `of` has its project.
function starts({
  bots,
  garden,
  lessons,
  ownBots,
  plans,
  roadmaps = [],
  splits = [],
  workflows,
}: Snapshot) {
  const waits = (
    state: { kind: string; note?: string; queue?: Queue },
    more: { item: string; of: { projectId: string }; title: string },
  ) =>
    state.kind === "waiting" && state.queue
      ? [{ ...more, detail: state.note, queue: state.queue }]
      : [];
  return [
    ...(plans?.list ?? []).flatMap(({ id, request, state, title }) =>
      waits(state, { item: planItem(id), of: request, title }),
    ),
    ...(workflows?.runs ?? []).flatMap((run) =>
      waits(run.state, { item: runItem(run.id), of: run, title: run.title }),
    ),
    ...(lessons?.list ?? []).flatMap((lesson) =>
      waits(lesson.state, {
        ...{ item: lessonItem(lesson.projectId), of: lesson },
        title: profileOf("lesson-finder").use,
      }),
    ),
    ...(garden?.looks ?? []).flatMap((look) =>
      waits(look.state, {
        ...{ item: gardenItem(look.projectId), of: look },
        title: profileOf("cleanup-finder").use,
      }),
    ),
    ...(ownBots?.waiting ?? []).flatMap((start) =>
      start.state.kind === "planned"
        ? waits(start.state.plan, {
            ...{ item: startKey(start.id), of: start },
            title: bots?.find((b) => b.id === start.botId)?.name ?? "A bot",
          })
        : [],
    ),
    ...roadmaps
      .filter((r) => r.state.kind === "running")
      .flatMap((roadmap) =>
        roadmap.steps.flatMap(({ state, title }) =>
          waits(state, { item: roadmapItem(roadmap.id), of: roadmap, title }),
        ),
      ),
    // One that is over or that the owner reads starts nothing.
    ...splits.flatMap((split) =>
      startsOf(split).flatMap(({ state, title }) =>
        waits(state, { item: splitItem(split.id), of: split, title }),
      ),
    ),
  ];
}

const longestFirst = <T extends { since: string }>(list: T[]) =>
  list.sort((a, b) => Date.parse(a.since) - Date.parse(b.since));

// The starts that wait for an account that is almost used, the longest first.
export const waitingForAccount = (data: Snapshot) =>
  longestFirst(
    starts(data).flatMap(({ of: _, queue, ...start }) =>
      queue.account
        ? [{ ...start, account: queue.account, since: queue.since }]
        : [],
    ),
  );

// The starts, and the designs and the results that go on later.
const allWaits = (data: Snapshot) => [
  ...starts(data),
  ...(data.designs ?? []).flatMap((design) =>
    design.queue
      ? [
          {
            ...{ item: designItem(design.id), of: design },
            ...{ title: design.title, detail: design.note },
            queue: design.queue,
          },
        ]
      : [],
  ),
  ...(data.completions ?? []).flatMap((result) =>
    result.hold?.queue
      ? [
          {
            ...{ item: resultItem(result.id), of: result },
            ...{ title: result.title, detail: result.hold.note },
            queue: result.hold.queue,
          },
        ]
      : [],
  ),
];

// What waits for a tool that is missing, the longest first.
export const waitingForTool = (data: Snapshot) =>
  longestFirst(
    allWaits(data).flatMap(({ of, queue, ...start }) =>
      queue.tool
        ? [
            {
              ...{ ...start, projectId: of.projectId },
              ...{ tool: queue.tool, since: queue.since },
            },
          ]
        : [],
    ),
  );

const longAway = 24 * 3_600_000;

// The computers that did not answer for a day, each with the work that waits for it. The work
// of a computer that is back sooner needs nobody.
export const waitingForComputer = (data: Snapshot, now = Date.now()) =>
  (data.computers ?? []).flatMap((computer) => {
    const { awaySince, id } = computer;
    if (!awaySince || now - Date.parse(awaySince) < longAway) return [];
    const items = [
      ...allWaits(data).filter(({ queue }) => queue.computer === id),
      // Its agent works there.
      ...(data.workflows?.runs ?? []).flatMap((run) =>
        run.state.kind === "waiting" && run.state.away === id
          ? [{ item: runItem(run.id), of: run, title: run.title }]
          : [],
      ),
    ].map(({ item, of, title }) => ({ item, projectId: of.projectId, title }));
    return items.length ? [{ ...computer, awaySince, items }] : [];
  });
