import { type Difference, type TeamEffect } from "../../shared/schema/team.ts";
import { useDucky } from "../lib/ducky.ts";
import { changesOf, groupsOf, keptBy } from "../../shared/state/effects.ts";
import { folderName } from "../../shared/state/follow.ts";

const listed = new Intl.ListFormat("en");

export const Differences = ({ list }: { list: Difference[] }) =>
  list.length > 0 && (
    <ul className="differences">
      {list.map(({ after, before, what }) => (
        <li key={what}>
          {before === undefined && after === undefined
            ? what
            : `${what}: ${before} → ${after}`}
        </li>
      ))}
    </ul>
  );

const Changes = ({ changes }: { changes: ReturnType<typeof changesOf> }) =>
  changes.map(({ text, warns, what = [] }) => (
    <div key={text} className="team-change">
      <p className={warns && "waiting"}>{text}</p>
      <Differences list={what} />
    </div>
  ));

// What changes in one project, on its own page.
export function ProjectEffect({ effect }: { effect: TeamEffect }) {
  const { data } = useDucky();
  return <Changes changes={changesOf(effect, data)} />;
}

// What changes in each project, and what stays.
export function TeamEffects({ projects }: { projects: TeamEffect[] }) {
  const { data } = useDucky();
  const nameOf = ({ sourceId }: TeamEffect) => folderName(data, sourceId);
  const byName = projects.toSorted((a, b) =>
    nameOf(a).localeCompare(nameOf(b)),
  );
  const groups = groupsOf(byName, data);
  const kept = keptBy(byName, data);
  return (
    <>
      {groups.length ? (
        <ul className="team-effects">
          {groups.map(({ changes, names }) => (
            <li
              key={names.join()}
              className="panel"
              aria-label={listed.format(names)}
            >
              <b>{listed.format(names)}</b>
              <Changes changes={changes} />
            </li>
          ))}
        </ul>
      ) : (
        <p>No project changes.</p>
      )}
      {kept.map((sentence) => (
        <p key={sentence}>{sentence}</p>
      ))}
    </>
  );
}
