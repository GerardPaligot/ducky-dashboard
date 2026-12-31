import { useQuery } from "@tanstack/react-query";
import { ChevronRight } from "lucide-react";
import { useState } from "react";
import { eventsAnswer, type DuckyEvent } from "../../shared/schema/events.ts";
import { ago } from "../../shared/state/work.ts";
import { read } from "../lib/connection.ts";

const most = 5;

// What the scripts of the owner said about this project, as plain text. It starts nothing.
export function Events({ projectId }: { projectId: string }) {
  const [all, setAll] = useState(false);
  const { data, error } = useQuery({
    queryKey: ["events", projectId],
    queryFn: ({ signal }) =>
      read(
        "/api/events?project=" + encodeURIComponent(projectId),
        eventsAnswer,
        { signal, failure: "Cannot read the events." },
      ),
    refetchInterval: 60_000,
    retry: false,
  });
  const events = data?.events ?? [];
  if (!events.length)
    return error ? (
      <section aria-label="Events">
        <h2>Events</h2>
        <p role="alert" className="failed">
          {error.message}
        </p>
      </section>
    ) : null;
  const other = all ? "Show less" : "Show all";
  return (
    <section aria-label="Events">
      <h2>
        Events
        <code>{events.length}</code>
        {events.length > most && (
          <button
            className="textbtn ml-auto"
            aria-label={other + " of the events"}
            aria-expanded={all}
            onClick={() => setAll(!all)}
          >
            {other}
          </button>
        )}
      </h2>
      <div className="panel events">
        {events.slice(0, all ? undefined : most).map((event) => (
          <EventRow key={event.id} {...event} />
        ))}
      </div>
    </section>
  );
}

function EventRow({ at, lastAt, more, text, type }: DuckyEvent) {
  const [first] = text.trim().split("\n");
  const summary = (
    <>
      <b>{type}</b>
      {first && <span className="event-text">{first}</span>}
      <small>
        From a script · {ago(at)}
        {more > 0 && `, and ${more} more, counted only`}
        {more > 0 && lastAt && ` · the last one ${ago(lastAt)}`}
      </small>
    </>
  );
  if (!text) return <div className="event">{summary}</div>;
  return (
    <details>
      <summary className="event">
        <ChevronRight />
        {summary}
      </summary>
      <pre tabIndex={0} aria-label="Text of the event">
        {text}
      </pre>
    </details>
  );
}
