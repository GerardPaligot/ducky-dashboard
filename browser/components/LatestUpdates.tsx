import { Activity } from "lucide-react";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import type { Open } from "../lib/navigation.ts";
import { age, events, key } from "../lib/work.ts";
import { Empty, Status } from "./ui.tsx";

export function LatestUpdates({ data, open }: { data: Snapshot; open: Open }) {
  const activity = events(data);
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
