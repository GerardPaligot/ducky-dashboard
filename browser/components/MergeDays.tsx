import { ChevronLeft, ChevronRight } from "lucide-react";
import {
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
} from "react";
import { countedIn, problemsIn } from "../../shared/merge-days.ts";
import {
  type MergeDay,
  type MergeDays as Days,
  type ProblemReason,
} from "../../shared/schema/merge-days.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { hasCode } from "../../shared/tasks.ts";
import { useDucky } from "../lib/ducky.ts";
import { taskHash } from "../lib/navigation.ts";
import { titleOf } from "../lib/results.ts";

const mostMarks = 3;

const countIn = ({ merges }: MergeDay) => countedIn(merges);

// "YYYY-MM-DD" alone would be a moment in UTC, which can be another day here.
function dateOf(date: string) {
  const [year, month, day] = date.split("-").map(Number);
  return new Date(year, month - 1, day);
}

const nameOf = (day: MergeDay) =>
  dateOf(day.date).toLocaleDateString([], {
    ...{ weekday: "long", month: "long", day: "numeric" },
  });

const recordedNames = { all: "Yes", part: "In part", none: "No" };

const withProblem = (count: number) => `${count} with a problem`;

function reasonText(reason: ProblemReason, shown: Snapshot) {
  switch (reason.kind) {
    case "reverted":
      return reason.pull
        ? `Taken back by #${reason.pull}`
        : `Taken back by the commit ${reason.commit!.slice(0, 7)}`;
    case "broke":
      return "The main branch was broken since this merge";
    case "caused":
      return `You said that it caused the problem in ${
        "pull" in reason.item
          ? "#" + reason.item.pull
          : titleOf(shown, reason.item.taskId)
      }`;
  }
}

// The words for a merge, or for a finished work in a project without a code service.
const wordsOf = (code: boolean) =>
  code
    ? { done: "merged", none: "No merge", tasks: "Merged tasks" }
    : { done: "finished", none: "No finished task", tasks: "Finished tasks" };

type Words = ReturnType<typeof wordsOf>;

// What a day has, in some words.
function contentOf(day: MergeDay, { done, none }: Words) {
  if (day.recorded === "none") return "not recorded";
  const count = countIn(day);
  const problems = problemsIn(day.merges);
  return [
    count || problems ? `${count} ${done}` : none.toLowerCase(),
    ...(problems ? [withProblem(problems)] : []),
    ...(day.recorded === "part" ? ["recorded in part"] : []),
  ].join(", ");
}

// The date under a day. In a month, each day has its number, and the first one of the chart
// and of a month has the name of the month. On a phone there is only room for the Mondays.
function DateUnder({
  day,
  isShort,
  isFirst,
}: {
  day: MergeDay;
  isShort: boolean;
  isFirst: boolean;
}) {
  const date = dateOf(day.date);
  const say = (options: Intl.DateTimeFormatOptions) =>
    date.toLocaleDateString([], options);
  if (isShort)
    return (
      <small>
        {say({ weekday: "short" })}
        <br />
        {date.getDate()}
      </small>
    );
  return (
    <>
      <small className="each-date">
        {date.getDate()}
        {(isFirst || date.getDate() === 1) && (
          <span>{say({ month: "short" })}</span>
        )}
      </small>
      {date.getDay() === 1 && (
        <small className="monday">
          {say({ month: "short", day: "numeric" })}
        </small>
      )}
    </>
  );
}

function OpenDay({
  day,
  words,
  project,
  move,
}: {
  day: MergeDay;
  words: Words;
  project: DuckyProject;
  // To the day before or after. Absent where there is none.
  move: { before?: () => void; after?: () => void };
}) {
  const { shown } = useDucky();
  const { cut, merges, recorded } = day;
  return (
    <section className="merge-day" aria-label={nameOf(day)}>
      <div className="merge-day-head">
        <h4 aria-live="polite">{nameOf(day)}</h4>
        <button
          className="secondary"
          aria-label="Previous day"
          aria-disabled={!move.before}
          onClick={move.before}
        >
          <ChevronLeft />
        </button>
        <button
          className="secondary"
          aria-label="Next day"
          aria-disabled={!move.after}
          onClick={move.after}
        >
          <ChevronRight />
        </button>
      </div>
      {merges.length ? (
        <ul aria-label={words.tasks}>
          {merges.map(({ counted, pull, reasons, taskId }) => (
            <li key={taskId + " " + pull}>
              <a href={taskHash(project.id, taskId)}>
                {titleOf(shown, taskId)}
              </a>
              {reasons.map((reason) => (
                <small className="problem-reason" key={JSON.stringify(reason)}>
                  <i className="merge-mark" aria-hidden />
                  {reasonText(reason, shown)}
                </small>
              ))}
              {!counted && <small>Merged again later</small>}
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted">
          {recorded === "none" ? "Not recorded" : words.none}
        </p>
      )}
      {recorded === "part" && (
        <p className="muted">Ducky did not record all of this day.</p>
      )}
      {cut && (
        <p className="muted">Only a part of this day is in the period.</p>
      )}
    </section>
  );
}

// The merges of each day, with a mark on those that had a problem. A project without a code
// service has its finished works.
export function MergeDays({
  mergeDays: { atLeast, days, merged, problems },
  project,
}: {
  mergeDays: Days;
  project: DuckyProject;
}) {
  const code = hasCode(project);
  const words = wordsOf(code);
  const [open, setOpen] = useState<string>();
  const [at, setAt] = useState<string>();
  const places = useRef<HTMLDivElement>(null);
  const placeOf = (date?: string) => days.findIndex((d) => d.date === date);
  // Another period can lack it.
  const known = placeOf(at ?? open);
  const focused = known < 0 ? days.length - 1 : known;
  const opened = placeOf(open);
  const top = Math.max(1, ...days.map(countIn));
  const isShort = days.length < 10;
  function show(place: number) {
    setOpen(days[place].date);
    setAt(days[place].date);
  }
  function onKeyDown(event: KeyboardEvent) {
    const to = {
      ArrowLeft: focused - 1,
      ArrowRight: focused + 1,
      Home: 0,
      End: days.length - 1,
    }[event.key];
    if (to === undefined || event.altKey || event.ctrlKey || event.metaKey)
      return;
    event.preventDefault();
    if (!days[to]) return;
    setAt(days[to].date);
    places.current?.querySelectorAll<HTMLElement>("button")[to].focus();
  }
  return (
    <section
      className="merge-days"
      aria-label={code ? "Merged each day" : "Finished each day"}
    >
      <h3>
        {merged} {words.done} · {atLeast && "at least "}
        {withProblem(problems)}
        {!code && " that you recorded"}
      </h3>
      <div className="merge-chart">
        <small className="merge-top" aria-hidden>
          {top}
        </small>
        <div
          className="merge-places"
          role="group"
          aria-label="Days"
          ref={places}
          onKeyDown={onKeyDown}
        >
          {days.map((day, i) => {
            const count = countIn(day);
            const marks = problemsIn(day.merges);
            return (
              <div key={day.date}>
                <button
                  className={"merge-place " + day.recorded}
                  style={{ "--part": count / top } as CSSProperties}
                  tabIndex={i === focused ? 0 : -1}
                  aria-expanded={i === opened}
                  aria-label={`${nameOf(day)}: ${contentOf(day, words)}`}
                  onClick={() => (i === opened ? setOpen(undefined) : show(i))}
                  onFocus={() => setAt(day.date)}
                >
                  {marks > mostMarks && <b>+</b>}
                  {Array.from(
                    { length: Math.min(marks, mostMarks) },
                    (_, n) => (
                      <i className="merge-mark" key={n} />
                    ),
                  )}
                  {count > 0 && <i className="merge-bar" />}
                </button>
                <DateUnder {...{ day, isShort }} isFirst={!i} />
              </div>
            );
          })}
        </div>
      </div>
      <ul className="merge-legend" aria-label="Signs of the chart">
        <li>
          <i className="merge-mark" /> With a problem
        </li>
        <li>
          <i className="merge-place none" /> Not recorded
        </li>
      </ul>
      {opened >= 0 && (
        <OpenDay
          {...{ words, project }}
          day={days[opened]}
          move={{
            ...(opened > 0 && { before: () => show(opened - 1) }),
            ...(opened < days.length - 1 && { after: () => show(opened + 1) }),
          }}
        />
      )}
      <div className="sr-only">
        <table>
          <caption>{code ? "Merged each day" : "Finished each day"}</caption>
          <thead>
            <tr>
              {["Day", words.tasks, "With a problem", "Recorded"].map(
                (name) => (
                  <th scope="col" key={name}>
                    {name}
                  </th>
                ),
              )}
            </tr>
          </thead>
          <tbody>
            {days.map((day) => (
              <tr key={day.date}>
                <th scope="row">{nameOf(day)}</th>
                <td>{countIn(day)}</td>
                <td>{problemsIn(day.merges)}</td>
                <td>{recordedNames[day.recorded]}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
