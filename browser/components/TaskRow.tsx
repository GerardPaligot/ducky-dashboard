import { ExternalLink, GitPullRequest } from "lucide-react";
import { type ReactNode } from "react";
import { type PR } from "../../shared/schema/pulls.ts";
import { useDucky } from "../lib/ducky.ts";
import { prEntry } from "../../shared/state/work.ts";
import { ClickNote } from "./ClickNotes.tsx";
import { Explain } from "./Explain.tsx";

// The names of the three columns, above the rows.
export const TaskColumns = ({ first = "Task" }: { first?: string }) => (
  <div className="project-task cols">
    <span className="with-explain">
      {first}
      <Explain of="usual" />
    </span>
    <span>Agents</span>
    <span>Pull request · CI</span>
  </div>
);

// One task: in the list of a project, and as a step of a plan. Both have the same columns.
export function TaskRow({
  lead,
  title,
  id,
  open,
  url,
  fold,
  depth = 0,
  agents,
  pulls,
  actions,
  children,
}: {
  // What stands before the title: the state, or the number of a step.
  lead: ReactNode;
  title: ReactNode;
  // The ID of the task, for an action on it that failed.
  id: string;
  // Opens the task. Without it, the title leads to `url`, if that is an address.
  open?: () => void;
  url?: string;
  // Hides and shows its subtasks.
  fold?: ReactNode;
  depth?: number;
  agents: ReactNode;
  pulls: ReactNode;
  // The buttons of a row that needs the owner.
  actions?: ReactNode;
  // The small lines under the title.
  children?: ReactNode;
}) {
  const isLink = !open && !!url?.startsWith("https://");
  const face = (
    <>
      {lead}
      <span>
        <span>
          {title}
          {isLink && <ExternalLink />}
        </span>
        {children}
      </span>
    </>
  );
  return (
    <div className="project-task">
      <div>
        <div
          className="task-node"
          style={{ paddingInlineStart: Math.min(depth, 6) * 14 }}
        >
          {fold}
          {open ? (
            <button className="task-title" onClick={open}>
              {face}
            </button>
          ) : isLink ? (
            <a
              className="task-title"
              href={url}
              target="_blank"
              rel="noreferrer"
            >
              {face}
            </a>
          ) : (
            <div className="task-title">{face}</div>
          )}
        </div>
        <ClickNote on={["Task:" + id]} small />
        {actions && <div className="task-actions">{actions}</div>}
      </div>
      <div>{agents}</div>
      <div>{pulls}</div>
    </div>
  );
}

// The pull requests of a task with the state of their CI. `link` is one that no list has.
export function TaskPulls({
  prs,
  link,
  none,
}: {
  prs: PR[];
  link?: { number: number; url: string };
  // What to say without one.
  none?: string;
}) {
  const { open } = useDucky();
  return (
    <>
      {prs.map((p) => (
        <button key={p.url} onClick={() => open(prEntry(p))}>
          <GitPullRequest />
          <code>#{p.number}</code>
          {p.ci && <span className={p.ci}>{p.ci}</span>}
        </button>
      ))}
      {link && (
        <a href={link.url} target="_blank" rel="noreferrer">
          <GitPullRequest />
          <code>#{link.number}</code>
        </a>
      )}
      {none && !prs.length && !link && <small>{none}</small>}
    </>
  );
}
