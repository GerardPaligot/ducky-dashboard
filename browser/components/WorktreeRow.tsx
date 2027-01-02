import { codeName } from "../../services/index.ts";
import { ArrowUpRight } from "lucide-react";
import { useLayoutEffect, useRef, type ReactNode } from "react";
import { progressTone } from "../../shared/progress.ts";
import { orchestratorNames } from "../../shared/schema/tools.ts";
import { type Worktree } from "../../shared/schema/worktrees.ts";
import { computerOf, pathOf } from "../../shared/places.ts";
import { nameOf } from "../../shared/state/computers.ts";
import { useDucky } from "../lib/ducky.ts";
import { agentEntry, age } from "../../shared/state/work.ts";
import { type Result } from "../lib/worktrees.ts";
import { plural, reasonOf } from "../../shared/state/worktrees.ts";
import { Status } from "./ui.tsx";

const focusable = ".act button:enabled, summary";

// One that is removed has no row.
const outcomes: Partial<
  Record<Result["state"], [tone: string, label: string]>
> = {
  waiting: ["idle", "Waiting"],
  removing: ["running", "Removing…"],
  stayed: ["waiting", "Not removed"],
  unconfirmed: ["failed", "Not confirmed"],
};

// The row leaves its section, so the focus goes to the one that takes its place, or else
// to the title. Call the result once the rows that leave with it are gone.
export function focusAfter(row: Element) {
  const rows = [...(row.parentElement?.children ?? [])];
  const at = rows.indexOf(row);
  const places = [
    ...rows.slice(at + 1),
    ...rows.slice(0, at).reverse(),
    row.closest(".section"),
  ];
  return (options?: FocusOptions) =>
    places
      .find((place) => place?.isConnected && place.querySelector(focusable))
      ?.querySelector<HTMLElement>(focusable)
      ?.focus(options);
}

export function WorktreeRow({
  worktree: w,
  showProject,
  size,
  result,
  pick,
  action,
  onLeave,
}: {
  worktree: Worktree;
  showProject: boolean;
  size?: string;
  // What a removal does with it.
  result?: Result;
  // Its checkbox, if it can be selected.
  pick?: ReactNode;
  action?: ReactNode;
  // It leaves the page with the focus, and is still there.
  onLeave(row: Element): void;
}) {
  const away = nameOf(useDucky().data, computerOf(w.id));
  const row = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = row.current!;
    return () => {
      if (el.contains(document.activeElement)) onLeave(el);
    };
  }, []);
  const [tone, label] = (result && outcomes[result.state]) ?? [];
  const missing = w.group === "missing";
  // During a removal, the owner has nothing to do about a missing folder.
  const reason = result?.reason ?? (result && missing ? "" : reasonOf(w));
  return (
    <div className="row worktree" ref={row}>
      {pick}
      <div className="what">
        <label htmlFor={w.id}>
          <b>{w.title}</b>
        </label>
        <small className={result?.reason && "reason"}>
          {[showProject && w.project, away && "On " + away, reason]
            .filter(Boolean)
            .join(" · ")}
        </small>
      </div>
      <div className="when">
        <small title={w.activeAt && new Date(w.activeAt).toLocaleString()}>
          {w.activeAt &&
            (missing ? "Last commit " : "Active ") +
              age(w.activeAt).replace(/\d+.$/, "$& ago")}
        </small>
        <small>{size}</small>
      </div>
      <div className="act">
        {tone ? <Status tone={tone}>{label}</Status> : action}
      </div>
      <Details worktree={w} />
    </div>
  );
}

function Details({
  worktree: {
    id,
    alone,
    branch,
    remote,
    head,
    files,
    commits,
    agents: here,
    pr,
    manager,
  },
}: {
  worktree: Worktree;
}) {
  const { data, open } = useDucky();
  const facts: [name: string, value: ReactNode][] = [
    ["Computer", nameOf(data, computerOf(id))],
    ["Path", pathOf(id)],
    ["Branch", branch ?? "None"],
    ["On " + codeName(), remote],
    ["Commit", head.slice(0, 7)],
    ["Not committed", files !== undefined && plural(files, "file")],
    [
      alone ? "Not in the default branch" : "Not on " + codeName(),
      commits !== undefined && plural(commits, "commit"),
    ],
    [
      "Agents",
      here.length > 0 &&
        here.map(({ id, title, status }) => {
          const agent = data.agents.find((a) => a.id === id);
          const tone = agent ? progressTone(agent) : status;
          const label = <Status tone={tone}>{title}</Status>;
          return agent ? (
            <button key={id} onClick={() => open(agentEntry(agent))}>
              {label}
            </button>
          ) : (
            <span key={id}>{label}</span>
          );
        }),
    ],
    [
      "Pull request",
      pr?.url.startsWith("https://") && (
        <a href={pr.url} target="_blank" rel="noreferrer">
          #{pr.number} {pr.title} <ArrowUpRight />
        </a>
      ),
    ],
    ["Tool", manager ? orchestratorNames[manager] : "Git"],
  ];
  return (
    <details>
      <summary>Details</summary>
      <dl>
        {facts.map(
          ([name, value]) =>
            value && (
              <div key={name}>
                <dt>{name}</dt>
                <dd>{value}</dd>
              </div>
            ),
        )}
      </dl>
    </details>
  );
}
