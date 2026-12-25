import { Activity } from "lucide-react";
import { useDucky } from "../lib/ducky.ts";
import { age, events, key } from "../lib/work.ts";
import { Empty, Status } from "./ui.tsx";

export function LatestUpdates() {
  const { open, shown } = useDucky();
  const activity = events(shown);
  return (
    <article>
      <h2>
        <Activity />
        Latest updates
      </h2>
      {activity.length ? (
        activity.map(({ entry, label, at, tone }) => (
          <button key={key(entry)} onClick={() => open(entry)}>
            <div className="line">
              <Status tone={tone}>{label}</Status>
              <code>{age(at)}</code>
            </div>
            <span>{entry.value.title}</span>
          </button>
        ))
      ) : (
        <Empty>No updates yet.</Empty>
      )}
    </article>
  );
}
