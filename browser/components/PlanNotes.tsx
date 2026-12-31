import { filesNote } from "../../shared/state/plans-between.ts";
import { type Between } from "../../shared/state/steps.ts";
import { nameOf } from "../../shared/roadmaps.ts";
import { type ShownRoadmap } from "../../shared/schema/roadmaps.ts";
import { useDucky } from "../lib/ducky.ts";

// The steps of other plans that nothing would start any more.
export const Losers = ({ list }: { list: Between[] }) =>
  list.length > 0 && (
    <div className="plan-losers">
      <p className="waiting">
        {list.length === 1
          ? "This step of another plan then needs you, because it waits for work that does not come:"
          : "These steps of other plans then need you, because they wait for work that does not come:"}
      </p>
      <ul>
        {list.map(({ plan, step }) => (
          <li key={step.launchId}>
            {step.title} ({nameOf(plan)})
          </li>
        ))}
      </ul>
    </div>
  );

const names = new Intl.ListFormat("en");
const quoted = (titles: string[]) =>
  names.format(titles.map((title) => `“${title}”`));

// Which other work may change the same files. The guess of the Chief of Staff can be wrong, so
// it stops nothing.
export function FilesLine({ plan }: { plan: ShownRoadmap }) {
  const { data } = useDucky();
  const { notCompared, shared, unread } = filesNote(plan, data);
  const [first, ...others] = shared;
  if (!first && !notCompared.length && !unread) return null;
  return (
    <div className="plan-files">
      {first && (
        <details>
          <summary>
            May change the same files as{" "}
            {others.length
              ? `${shared.length} other tasks`
              : `“${first.title}”` + (first.plan ? ` (${first.plan})` : "")}
          </summary>
          <p>This is a guess of the Chief of Staff.</p>
          <ul>
            {shared.map(({ plan: name, steps, title }) => (
              <li key={title + name}>
                “{title}”{name && ` (${name})`}: the same files as{" "}
                {quoted(steps)}
              </li>
            ))}
          </ul>
        </details>
      )}
      {notCompared.length > 0 && (
        <p className="muted">
          Not compared, because their files are not known:{" "}
          {plan.steps.some((s) => s.files) ? quoted(notCompared) : "all steps"}
        </p>
      )}
      {unread && (
        <p className="muted">Ducky could not read all running work.</p>
      )}
    </div>
  );
}
