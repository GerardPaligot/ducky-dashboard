import { useQuery } from "@tanstack/react-query";
import { Check } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { refusalsAnswer, type Refused } from "../../shared/schema/refusals.ts";
import {
  commandOf,
  refusedBy,
  type RefusedHead,
} from "../../shared/state/refusals.ts";
import { ago } from "../../shared/state/work.ts";
import { useClick, useOff } from "../lib/clicking.ts";
import { read } from "../lib/connection.ts";
import { useDucky } from "../lib/ducky.ts";
import { ActButton } from "./ui.tsx";

const most = 5;

// The commands of the owner that Ducky refused to the bots of this project.
export function Refusals({ projectId }: { projectId: string }) {
  const { arrived, data: overview, spot } = useDucky();
  const [all, setAll] = useState(false);
  const section = useRef<HTMLElement>(null);
  // What the overview knows is newer than the last read, so each new refusal reads it again.
  const version = (overview.refusals ?? [])
    .filter((r) => r.projectId === projectId)
    .map((r) => r.lastAt)
    .join();
  const { data, error } = useQuery({
    queryKey: ["refusals", projectId, version],
    queryFn: ({ signal }) =>
      read(
        "/api/refusals?project=" + encodeURIComponent(projectId),
        refusalsAnswer,
        { signal, failure: "Cannot read the refused commands." },
      ),
    placeholderData: (old, query) =>
      query?.queryKey[1] === projectId ? old : undefined,
    refetchInterval: ({ state }) => (state.error ? 60_000 : false),
    retry: false,
  });
  const refusals = data?.refusals ?? [];
  const isAsked = refusals.some((r) => r.agentId === spot);
  useEffect(() => {
    if (!isAsked) return;
    section.current?.focus({ preventScroll: true });
    section.current?.scrollIntoView();
    arrived();
  }, [isAsked]);
  if (!refusals.length && !error) return null;
  const other = all ? "Show less" : "Show all";
  return (
    <section aria-label="Refused commands" ref={section} tabIndex={-1}>
      <h2>
        Refused commands
        {refusals.length > 0 && <code>{refusals.length}</code>}
        {refusals.length > most && (
          <button
            className="textbtn ml-auto"
            aria-label={other + " of the refused commands"}
            aria-expanded={all}
            onClick={() => setAll(!all)}
          >
            {other}
          </button>
        )}
      </h2>
      {refusals.length ? (
        <div className="panel events refusals">
          {refusals.slice(0, all ? undefined : most).map((one) => (
            <RefusalRow key={one.agentId + " " + one.action} {...one} />
          ))}
        </div>
      ) : (
        <p role="alert" className="failed">
          {error?.message}
        </p>
      )}
    </section>
  );
}

function RefusalRow(one: Refused) {
  const { data: overview } = useDucky();
  const { action, count, lastAt } = one;
  return (
    <div className="event">
      <b>{refusedBy(one, overview)}</b>
      <span className="event-text">{commandOf(action)}</span>
      <small>
        Refused {count === 1 ? "once" : `${count} times`} · {ago(lastAt)}
      </small>
    </div>
  );
}

// Takes the refusals of this agent away from **Needs you**.
export function SeenButton({ id, title }: RefusedHead) {
  const act = useClick();
  const on = ["Refused:" + id];
  const off = useOff(on);
  return (
    <div className="run-actions">
      <ActButton
        className="secondary"
        {...{ off, title: off, "aria-label": "Seen: " + title }}
        onClick={() =>
          void act({
            ...{ kind: "refusal", title, on },
            request: { agentId: id },
          })
        }
      >
        <Check />
        Seen
      </ActButton>
    </div>
  );
}
