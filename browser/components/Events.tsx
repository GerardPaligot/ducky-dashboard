import { useQuery } from "@tanstack/react-query";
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
    return error ? <p className="muted">{error.message}</p> : null;
  return (
    <section aria-label="Events">
      <h2>
        Events
        <code>{events.length}</code>
        {events.length > most && !all && (
          <button
            className="textbtn ml-auto"
            aria-label="Show all events"
            onClick={() => setAll(true)}
          >
            Show all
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
      <summary className="event">{summary}</summary>
      <pre>{text}</pre>
    </details>
  );
}
