import { ArrowUpRight, Send } from "lucide-react";
import { useId, useRef, useState } from "react";
import { toReadIn } from "../../shared/improvements.ts";
import { codeNameAt } from "../../shared/links.ts";
import { mostFound } from "../../shared/schema/local.ts";
import { type ShownRun, type Worker } from "../../shared/schema/workflows.ts";
import { useDucky } from "../lib/ducky.ts";
import { useWorkflowChange } from "../lib/workflows.ts";
import { type Part } from "../../shared/schema/parts.ts";
import { PartOf } from "./Proof.tsx";
import { useReports } from "./Reports.tsx";
import { StepBot } from "./Steps.tsx";
import { Reason, Status } from "./ui.tsx";

type Improvement = {
  id: string;
  by?: Worker;
  // Its words, if Ducky has them.
  text?: string;
  place?: string;
  part?: Part;
  // Where its words are, if they are not here.
  url?: string;
  sent: boolean;
};

const sentence =
  "The author does not correct these by itself. Send it the ones that you want.";

// Why the owner can send nothing from here.
function problemOf({ dismissed, state, steps }: ShownRun) {
  if (dismissed || state.kind === "stopped")
    return "The workflow of this task ended, so Ducky sends nothing more.";
  if (!steps.some((s) => s.id === "fix"))
    return "Nobody corrects the findings in this project.";
}

// The improvements that nobody was asked to correct. The owner sends some to the author.
export function Improvements({
  list,
  run,
}: {
  list: Improvement[];
  run: ShownRun;
}) {
  const { data } = useDucky();
  const { act, busy, error } = useWorkflowChange();
  const [picked, setPicked] = useState<string[]>([]);
  const heading = useRef<HTMLHeadingElement>(null);
  const headingId = useId();
  if (!list.length) return null;
  const left = list.filter((i) => !i.sent);
  // One that was sent since, also from another device, is not in the choice any more.
  const chosen = left.filter((i) => picked.includes(i.id)).map((i) => i.id);
  const problem = left.length ? problemOf(run) : undefined;
  const tooMany =
    chosen.length > mostFound
      ? `Send at most ${mostFound} at the same time.`
      : undefined;
  const nameOf = ({ by, id, text, url }: Improvement) => {
    if (text) return text;
    const name = data.bots?.find((b) => b.id === by)?.name ?? "A bot";
    // The number is the one in the mark on the code service. In Ducky, the words went away
    // some time after the task.
    return url ? `${name}, improvement ${id.split(".")[1]}` : name;
  };
  return (
    <section className="improvements" aria-labelledby={headingId}>
      <h4 ref={heading} id={headingId} tabIndex={-1}>
        Improvements to read
      </h4>
      {left.length > 0 && <p>{problem ?? sentence}</p>}
      <ul aria-labelledby={headingId}>
        {list.map((improvement) => {
          const { by, id, part, place, sent, text, url } = improvement;
          const name = nameOf(improvement);
          return (
            <li key={id}>
              <div className="finding-head">
                {text && (
                  <span className="finding-bot">
                    <StepBot by={by} />
                  </span>
                )}
                <PartOf part={part} />
                {place && <code>{place}</code>}
                {url && !text && (
                  <a
                    href={url}
                    target="_blank"
                    rel="noreferrer"
                    aria-label={`Read it on ${codeNameAt(url)}: ${name}`}
                  >
                    Read it on {codeNameAt(url)} <ArrowUpRight />
                  </a>
                )}
                {sent && <Status tone="idle">Sent to the author</Status>}
              </div>
              {sent || problem ? (
                <p>{name}</p>
              ) : (
                <label>
                  <input
                    type="checkbox"
                    checked={chosen.includes(id)}
                    disabled={busy}
                    onChange={(e) =>
                      setPicked(
                        e.target.checked
                          ? [...chosen, id]
                          : chosen.filter((c) => c !== id),
                      )
                    }
                  />
                  <span>{name}</span>
                </label>
              )}
            </li>
          );
        })}
      </ul>
      {left.length > 0 && !problem && (
        <button
          className="secondary"
          disabled={busy || !chosen.length || !!tooMany}
          onClick={() => {
            // The button can go away with the last one.
            heading.current?.focus();
            act({ type: "improve", id: run.id, findings: chosen });
          }}
        >
          <Send />
          Send to the author{chosen.length > 0 && ` (${chosen.length})`}
        </button>
      )}
      <Reason>{tooMany}</Reason>
      {error && (
        <p role="alert" className="failed">
          {error.message}
        </p>
      )}
    </section>
  );
}

// Those in the text of a review on the code service. A report has their words.
export const PullImprovements = ({ run }: { run: ShownRun }) =>
  // Without one, nothing is read.
  toReadIn(run).length || run.improved?.length ? <OnPull run={run} /> : null;

function OnPull({ run }: { run: ShownRun }) {
  const { data } = useReports(run);
  const left = toReadIn(run);
  const sent = (run.improved ?? []).flatMap((i) => i.findings);
  const list = [...left, ...sent].map((id): Improvement => {
    const [launch, number] = id.split(".");
    const said = data?.reports
      .find((r) => r.id === launch)
      ?.said?.find((s) => s.number === Number(number));
    return {
      ...{ id, sent: !left.includes(id), url: run.pull?.url },
      by: run.steps.find((s) => s.requestId === launch)?.by as Worker,
      ...{ text: said?.about, part: said?.part },
    };
  });
  return <Improvements {...{ list, run }} />;
}
