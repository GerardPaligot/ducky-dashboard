import { useState } from "react";
import { type CausedItem } from "../../shared/schema/merge-days.ts";
import { type Results } from "../../shared/schema/results.ts";
import { causeOf, pullLink } from "../lib/results.ts";
import { counted } from "../../shared/state/stage-line.ts";
import { CauseFrame } from "./CauseFrame.tsx";
import { PullLink, ResultState } from "./Results.tsx";
import { useResults, useSuspects, useVerdict } from "./useResults.ts";

// The pull requests that last changed the same lines. Asked only once the owner looks.
function Suspects({
  projectId,
  results,
  pull,
  own,
  choose,
}: {
  projectId: string;
  results: Results;
  pull?: number;
  own: number[];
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
            <button className="secondary" onClick={() => choose(number)}>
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
  choose,
}: {
  own: number[];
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
      <button className="secondary" disabled={!number || !!problem}>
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
  const form = `verdict:cause:${projectId}:${JSON.stringify(items[0])}`;
  const act = useVerdict(title, "Cause saved", form);
  const current = causeOf(results, items);
  const own = items.flatMap((item) => ("pull" in item ? [item.pull] : []));
  const record = (cause?: number) => {
    const item = current?.item ?? items[0];
    act({ type: "cause", projectId, cause, item });
  };
  return (
    <CauseFrame
      {...{ title, form }}
      current={
        current && (
          <PullLink
            url={pullLink(results, current.cause)}
            number={current.cause}
          />
        )
      }
      remove={() => record()}
      offer="Choose the pull request"
      question="Did a pull request cause this problem?"
    >
      {(close) => {
        const choose = (cause: number) => {
          record(cause);
          close();
        };
        return (
          <>
            <Suspects {...{ projectId, results, pull, own, choose }} />
            <Other {...{ own, choose }} />
          </>
        );
      }}
    </CauseFrame>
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
