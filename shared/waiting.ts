import { lessonItem } from "./lessons.ts";
import { planItem } from "./plans.ts";
import { roadmapItem } from "./roadmaps.ts";
import { type Queue } from "./schema/limits.ts";
import { profileOf } from "./schema/profiles.ts";
import { type Snapshot } from "./schema/snapshot.ts";
import { runItem } from "./workflows-words.ts";

// The starts that wait for an account that is almost used, the longest first.
export function waitingForAccount({
  lessons,
  plans,
  roadmaps = [],
  workflows,
}: Snapshot) {
  const waits = (
    state: { kind: string; note?: string; queue?: Queue },
    item: string,
    title: string,
  ) =>
    state.kind === "waiting" && state.queue?.account
      ? [
          {
            ...{ account: state.queue.account, since: state.queue.since },
            ...{ item, title, detail: state.note },
          },
        ]
      : [];
  return [
    ...(plans?.list ?? []).flatMap(({ id, state, title }) =>
      waits(state, planItem(id), title),
    ),
    ...(workflows?.runs ?? []).flatMap(({ id, state, title }) =>
      waits(state, runItem(id), title),
    ),
    ...(lessons?.list ?? []).flatMap(({ projectId, state }) =>
      waits(state, lessonItem(projectId), profileOf("lesson-finder").use),
    ),
    ...roadmaps
      .filter((r) => r.state.kind === "running")
      .flatMap(({ id, steps }) =>
        steps.flatMap(({ state, title }) =>
          waits(state, roadmapItem(id), title),
        ),
      ),
  ].sort((a, b) => Date.parse(a.since) - Date.parse(b.since));
}
