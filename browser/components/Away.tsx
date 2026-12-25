import { ArrowUpRight, Check, ChevronRight } from "lucide-react";
import { useState } from "react";
import { activityLabels } from "../../shared/attention.ts";
import {
  type Activity,
  type ActivityKind,
} from "../../shared/schema/activity.ts";
import { age } from "../lib/work.ts";
import { Status } from "./ui.tsx";

const tones: Record<ActivityKind, string> = {
  "agent-failed": "failed",
  "agent-waiting": "waiting",
  "agent-finished": "passed",
  "pr-failed": "failed",
  "pr-conflicts": "waiting",
  "pr-changes": "waiting",
  "pr-requested": "waiting",
  "pr-approved": "passed",
  "pr-merged": "passed",
  "pr-closed": "idle",
  "task-added": "idle",
  "plan-started": "running",
  "plan-attention": "waiting",
};

const first = 6;

export function Away({
  list,
  since,
  canOpen,
  open,
  dismiss,
}: {
  list: Activity[];
  since: number;
  canOpen: (item: string) => boolean;
  open: (item: string) => void;
  dismiss: () => void;
}) {
  const [all, setAll] = useState(false);
  const shown = all ? list : list.slice(0, first);
  return (
    <section>
      <h2>
        Since you left
        <code>{age(new Date(since).toISOString())} ago</code>
        <button className="textbtn ml-auto" onClick={dismiss}>
          <Check /> Dismiss
        </button>
      </h2>
      <div className="panel">
        {shown.map((a) => {
          const content = (
            <>
              <Status tone={tones[a.kind]}>{activityLabels[a.kind]}</Status>
              <b>{a.title}</b>
              <code>{age(a.at)}</code>
            </>
          );
          // A merged PR has no card any more, but its page still exists.
          return canOpen(a.item) ? (
            <button
              key={a.id}
              className="row away"
              onClick={() => open(a.item)}
            >
              {content}
              <ChevronRight />
            </button>
          ) : a.url?.startsWith("https://") ? (
            <a
              key={a.id}
              className="row away"
              href={a.url}
              target="_blank"
              rel="noreferrer"
            >
              {content}
              <ArrowUpRight />
            </a>
          ) : (
            <div key={a.id} className="row away">
              {content}
            </div>
          );
        })}
        {list.length > shown.length && (
          <button className="row" onClick={() => setAll(true)}>
            Show {list.length - shown.length} more
          </button>
        )}
      </div>
    </section>
  );
}
