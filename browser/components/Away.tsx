import { ArrowUpRight, Check, ChevronRight } from "lucide-react";
import { useState } from "react";
import { activityLabels } from "../../shared/attention.ts";
import { type ActivityKind } from "../../shared/schema/activity.ts";
import { missed } from "../lib/away.ts";
import { useDucky } from "../lib/ducky.ts";
import { age } from "../../shared/state/work.ts";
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
  "design-ready": "waiting",
  "main-broken": "failed",
  "main-untested": "waiting",
  "main-passed": "passed",
  "task-added": "idle",
  "task-completed": "passed",
  "plan-started": "running",
  "plan-attention": "waiting",
  "project-missing": "waiting",
  "quota-waiting": "waiting",
  "result-ready": "waiting",
  "roadmap-attention": "waiting",
  "roadmap-proposed": "waiting",
  "split-attention": "waiting",
  "split-proposed": "waiting",
  "tool-missing": "waiting",
  "workflow-asks": "waiting",
  "workflow-merged": "passed",
  "workflow-ready": "passed",
  "workflow-stopped": "waiting",
};

// News of a pull request that is still open.
const openPulls = new Set<ActivityKind>([
  ...(["pr-failed", "pr-conflicts", "pr-changes"] as const),
  ...(["pr-requested", "pr-approved"] as const),
]);

const first = 6;

export function Away() {
  const { away, card, data, open, openNamed } = useDucky();
  const [all, setAll] = useState(false);
  const list = missed(data.activity ?? [], away.record);
  if (!list.length) return null;
  const shown = all ? list : list.slice(0, first);
  return (
    <section>
      <h2>
        Since you left
        <code>{age(new Date(away.record.from!).toISOString())} ago</code>
        <button className="textbtn ml-auto" onClick={away.dismiss}>
          <Check /> Dismiss
        </button>
      </h2>
      <div className="panel">
        {shown.map((a) => {
          const content = (
            <>
              <Status tone={tones[a.kind]}>{activityLabels[a.kind]}</Status>
              <b>
                {a.title}
                {a.detail && <small>{a.detail}</small>}
              </b>
              <code>{age(a.at)}</code>
            </>
          );
          // A merged PR has no card any more, but its page still exists. An open one of a
          // project with no work there is only in the list of its project.
          const entry = card(a.item);
          const unread = !entry && openPulls.has(a.kind);
          return entry || unread ? (
            <button
              key={a.id}
              className="row away"
              onClick={() => (entry ? open(entry) : openNamed(a.item))}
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
