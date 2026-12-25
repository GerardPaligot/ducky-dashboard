import { ArrowUpRight, Check, GitBranch, Trash2 } from "lucide-react";
import { Empty, Section, Status } from "../components/ui.tsx";
import { remote } from "../lib/connection.ts";
import { useDucky } from "../lib/ducky.ts";
import { type Open } from "../lib/navigation.ts";
import { type View } from "../lib/view.ts";
import { agentEntry, age } from "../lib/work.ts";
import {
  freedText,
  plural,
  reasons,
  safeWorktrees,
  worktreeName as name,
  type Result,
} from "../lib/worktrees.ts";
import { progressTone } from "../../shared/progress.ts";
import { type Agent } from "../../shared/schema/agents.ts";
import {
  worktreeGroup,
  type Worktree,
  type WorktreeGroup,
} from "../../shared/schema/worktrees.ts";

const groups: Record<WorktreeGroup, { title: string; note: string }> = {
  risk: {
    title: "At risk",
    note: "Their task or pull request is finished, or nobody worked here for a week, but some work is not on GitHub.",
  },
  unknown: {
    title: "Unknown",
    note: "Ducky could not check everything, so it keeps them.",
  },
  missing: {
    title: "Folder missing",
    note: "Git still lists them, but their folders are gone.",
  },
  safe: {
    title: "Safe to remove",
    note: "All their work is on GitHub. Their task or pull request is finished, or nobody worked here for a week.",
  },
  waiting: {
    title: "Waiting",
    note: "Nobody worked here for a week, but their task or pull request is still open.",
  },
  active: {
    title: "In progress",
    note: "An agent runs here, or there was activity in the last week.",
  },
  kept: {
    title: "Kept",
    note: "No work is at risk, but Ducky never removes them.",
  },
};

const outcomes: Record<Result["state"], [tone: string, label: string]> = {
  waiting: ["idle", "Waiting"],
  removing: ["running", "Removing…"],
  removed: ["passed", "Removed"],
  kept: ["waiting", "Kept"],
  unconfirmed: ["failed", "Not confirmed"],
};

function Worktrees() {
  const { data, filter, open, show, worktrees } = useDucky();
  const { list, failed, selected, select, results, removing } = worktrees;
  const ids = selected.map((w) => w.id);
  const safe = safeWorktrees(list);
  const freed = removing ? undefined : freedText(results);
  const shown =
    list?.worktrees.filter((w) =>
      filter.matches(
        [
          name(w),
          w.project,
          w.id,
          groups[w.group].title,
          w.pr && `#${w.pr.number} ${w.pr.title}`,
          ...w.agents.map((a) => a.title),
        ].join(" "),
      ),
    ) ?? [];
  return (
    <>
      <p className="muted">
        {remote
          ? "Work that is not on GitHub, and worktrees that you can remove on your Mac."
          : "Find work that is not on GitHub, and remove the worktrees that you no longer need. Ducky checks each one again before it removes it."}
      </p>
      {failed && (
        <div className="warning" role="alert">
          Cannot check the worktrees. {list && "Showing the last check. "}
          <button disabled={worktrees.checking} onClick={worktrees.refresh}>
            Retry
          </button>
        </div>
      )}
      {list?.errors.map(({ project, reason }) => (
        <div key={project + reason} className="warning">
          {project} · {reason}
        </div>
      ))}
      {list &&
        (safe.length ? (
          <button
            className="primary"
            disabled={removing}
            onClick={() => show({ kind: "cleanUp", worktrees: safe })}
          >
            <Trash2 />
            Clean up {safe.length}
          </button>
        ) : (
          <p>No worktree is safe to remove.</p>
        ))}
      {results.length > 0 && (
        <section>
          <h2>
            {removing ? "Removing" : "Result"}
            <code>{results.length}</code>
            {!removing && (
              <button className="textbtn ml-auto" onClick={worktrees.dismiss}>
                <Check /> Dismiss
              </button>
            )}
          </h2>
          {freed && <p className="muted">{freed}</p>}
          <div className="panel" aria-live="polite">
            {results.map(({ worktree, state, reason }) => (
              <div key={worktree.id} className="row worktree">
                <div>
                  <b>{name(worktree)}</b>
                  <small>{worktree.id}</small>
                  {reason && <small className="reason">{reason}</small>}
                </div>
                <Status tone={outcomes[state][0]}>{outcomes[state][1]}</Status>
              </div>
            ))}
          </div>
        </section>
      )}
      {!list && !failed && <Empty>Checking worktrees…</Empty>}
      {list &&
      !shown.length &&
      (list.worktrees.length || !list.errors.length) ? (
        <Empty>No worktrees to display.</Empty>
      ) : null}
      {worktreeGroup.options.map((group) => {
        const rows = shown.filter((w) => w.group === group);
        const removable = remote ? [] : rows.filter((w) => w.removable);
        const all = removable.map((w) => w.id);
        const { title, note } = groups[group];
        return (
          rows.length > 0 && (
            <Section key={group} title={title} count={rows.length} note={note}>
              {all.length > 0 && (
                <label className="row worktree pick">
                  <input
                    type="checkbox"
                    aria-label={"Select all · " + title}
                    checked={all.every((id) => ids.includes(id))}
                    disabled={removing}
                    onChange={(e) => select(all, e.target.checked)}
                  />
                  <span>Select all</span>
                </label>
              )}
              {rows.map((w) => (
                <div
                  key={w.id}
                  className={"row worktree" + (all.length ? " pick" : "")}
                >
                  {all.includes(w.id) ? (
                    <input
                      type="checkbox"
                      id={w.id}
                      checked={ids.includes(w.id)}
                      disabled={removing}
                      onChange={(e) => select([w.id], e.target.checked)}
                    />
                  ) : (
                    all.length > 0 && <span />
                  )}
                  <div>
                    <label htmlFor={w.id}>
                      <b>{name(w)}</b>
                    </label>
                    <small>
                      {w.project} · {w.id}
                    </small>
                    <Facts worktree={w} agents={data.agents} open={open} />
                    {w.reason && <small>{reasons[w.reason]}</small>}
                    {w.note && <small>{w.note}</small>}
                  </div>
                  {w.activeAt && (
                    <code title={new Date(w.activeAt).toLocaleString()}>
                      {group === "missing" ? "Last commit " : "Active "}
                      {age(w.activeAt).replace(/\d+.$/, "$& ago")}
                    </code>
                  )}
                </div>
              ))}
            </Section>
          )
        );
      })}
      {!remote && selected.length > 0 && (
        <div className="selection">
          <button onClick={() => select(ids, false)}>Clear selection</button>
          <button
            className="primary"
            disabled={!data.csrf}
            onClick={() => show({ kind: "worktrees", worktrees: selected })}
          >
            <Trash2 />
            Remove {plural(selected.length, "worktree")}
          </button>
        </div>
      )}
    </>
  );
}

function Facts({
  worktree: { files, commits, agents: here, pr },
  agents,
  open,
}: {
  worktree: Worktree;
  agents: Agent[];
  open: Open;
}) {
  if (!files && !commits && !here.length && !pr) return null;
  return (
    <div className="facts">
      {!!files && (
        <span className="waiting">{plural(files, "file")} not committed</span>
      )}
      {!!commits && (
        <span className="waiting">
          {plural(commits, "commit")} not on GitHub
        </span>
      )}
      {here.map(({ id, title, status }) => {
        const agent = agents.find((a) => a.id === id);
        const tone = agent ? progressTone(agent) : status;
        const label = <Status tone={tone}>{title}</Status>;
        return agent ? (
          <button key={id} onClick={() => open(agentEntry(agent))}>
            {label}
          </button>
        ) : (
          <span key={id}>{label}</span>
        );
      })}
      {pr?.url.startsWith("https://") && (
        <a href={pr.url} target="_blank" rel="noreferrer">
          #{pr.number} {pr.title} <ArrowUpRight />
        </a>
      )}
    </div>
  );
}

export const worktrees: View<"Worktrees"> = {
  name: "Worktrees",
  icon: GitBranch,
  filter: true,
  hasAddress: true,
  Content: Worktrees,
};
