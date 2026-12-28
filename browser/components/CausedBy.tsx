import { useState } from "react";
import { repairsSomething } from "../../shared/results.ts";
import { type CausedItem, type Results } from "../../shared/schema/results.ts";
import { causeOf, counted, pullLink } from "../lib/results.ts";
import { PullLink, ResultState } from "./Results.tsx";
import { useKeptFocus } from "./useKeptFocus.ts";
import { useResultChange, useResults, useSuspects } from "./useResults.ts";

// The pull requests that last changed the same lines. Asked only once the owner looks.
function Suspects({
  projectId,
  results,
  pull,
  own,
  disabled,
  choose,
}: {
  projectId: string;
  results: Results;
  pull?: number;
  own: number[];
  disabled: boolean;
  choose: (cause: number) => void;
}) {
  const { data, error, isFetching, refetch } = useSuspects(projectId, pull);
  if (pull === undefined)
    return (
      <p className="muted">
        Without a pull request, Ducky cannot suggest one. Give its number.
      </p>
    );
  if (isFetching && !data)
    return (
      <p className="muted" role="status">
        Looking for who last changed these lines…
      </p>
    );
  if (error) return <ResultState error={error} retry={() => void refetch()} />;
  const pulls = data?.pulls.filter((p) => !own.includes(p.number)) ?? [];
  return pulls.length ? (
    <>
      <p className="muted">
        These last changed the lines that #{pull} changes. That does not prove
        that they caused the problem.
      </p>
      <ul className="suspects" aria-label="Suggested pull requests">
        {pulls.map(({ number, lines }) => (
          <li key={number}>
            <PullLink url={pullLink(results, number)} number={number} />
            <span>{counted(lines, "line")}</span>
            <button
              className="secondary"
              disabled={disabled}
              onClick={() => choose(number)}
            >
              Choose #{number}
            </button>
          </li>
        ))}
      </ul>
    </>
  ) : (
    <p className="muted">
      Ducky found no pull request that last changed these lines. Give its
      number.
    </p>
  );
}

function Other({
  own,
  disabled,
  choose,
}: {
  own: number[];
  disabled: boolean;
  choose: (cause: number) => void;
}) {
  const [text, setText] = useState("");
  const number = Number(text.trim().match(/^#?(\d{1,9})$/)?.[1] ?? 0);
  const problem = !text.trim()
    ? undefined
    : !number
      ? "Enter the number of a pull request, such as 41."
      : own.includes(number)
        ? "This is the pull request that repairs the problem."
        : undefined;
  return (
    <form
      className="other-cause"
      onSubmit={(e) => {
        e.preventDefault();
        if (number && !problem) choose(number);
      }}
    >
      <label>
        Another pull request
        <input
          inputMode="numeric"
          autoComplete="off"
          placeholder="Its number"
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
      </label>
      <button className="secondary" disabled={disabled || !number || !!problem}>
        Save
      </button>
      {problem && (
        <small role="alert" className="waiting">
          {problem}
        </small>
      )}
    </form>
  );
}

// Which pull request caused the problem that a task or a pull request repairs. Only the
// owner says it. `items` are the same work, and the first one is where it is recorded.
export function CausedBy({
  projectId,
  results,
  items,
  pull,
  title,
}: {
  projectId: string;
  results: Results;
  items: [CausedItem, ...CausedItem[]];
  // The pull request whose lines Ducky looks at.
  pull?: number;
  title: string;
}) {
  const [open, setOpen] = useState(false);
  const change = useResultChange("Cause saved");
  const area = useKeptFocus<HTMLElement>("button");
  const current = causeOf(results, items);
  const own = items.flatMap((item) => ("pull" in item ? [item.pull] : []));
  const record = (cause?: number) =>
    change.mutate(
      {
        ...{ type: "cause", projectId, cause },
        item: current?.item ?? items[0],
      },
      { onSuccess: () => setOpen(false) },
    );
  return (
    <section className="caused-by" aria-label="Caused by" {...area}>
      {(open || current || repairsSomething(title)) && <h3>Caused by</h3>}
      {current && (
        <p className="cause">
          <PullLink
            url={pullLink(results, current.cause)}
            number={current.cause}
          />
          {!open && (
            <>
              <button className="secondary" onClick={() => setOpen(true)}>
                Change
              </button>
              <button
                className="secondary"
                disabled={change.isPending}
                onClick={() => record()}
              >
                Remove
              </button>
            </>
          )}
        </p>
      )}
      {!current &&
        !open &&
        (repairsSomething(title) ? (
          <>
            <p className="muted">
              This seems to repair something. Ducky records nothing without your
              choice.
            </p>
            <button className="secondary" onClick={() => setOpen(true)}>
              Choose the pull request
            </button>
          </>
        ) : (
          <button className="textbtn" onClick={() => setOpen(true)}>
            Did a pull request cause this problem?
          </button>
        ))}
      {open && (
        <>
          <Suspects
            {...{ projectId, results, pull, own }}
            disabled={change.isPending}
            choose={record}
          />
          <Other own={own} disabled={change.isPending} choose={record} />
          <button className="textbtn" onClick={() => setOpen(false)}>
            Cancel
          </button>
        </>
      )}
      {change.error && (
        <p role="alert" className="failed">
          {change.error.message}
        </p>
      )}
    </section>
  );
}

// The same in the panel of a pull request, which shows no other result.
export function PullCause({
  projectId,
  number,
  title,
  taskIds,
}: {
  projectId: string;
  number: number;
  title: string;
  // The tasks on the page. Ducky can have recorded another one.
  taskIds: string[];
}) {
  const about = { pulls: [number] };
  const { data, error, refetch } = useResults(projectId, about);
  const works = data?.works.filter((w) => w.pull === number) ?? [];
  const tasks = new Set([...taskIds, ...works.flatMap((w) => w.taskId ?? [])]);
  return data ? (
    <CausedBy
      projectId={projectId}
      results={data}
      items={[{ pull: number }, ...[...tasks].map((taskId) => ({ taskId }))]}
      pull={number}
      title={title}
    />
  ) : error ? (
    <ResultState error={error} retry={() => void refetch()} />
  ) : null;
}
