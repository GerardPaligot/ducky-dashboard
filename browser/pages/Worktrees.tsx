import { ArrowUpRight, Check, GitBranch, Trash2 } from "lucide-react";
import { Empty, Reason, Section, Status } from "../components/ui.tsx";
import { Refused, remote } from "../lib/connection.ts";
import { useDucky } from "../lib/ducky.ts";
import { type Open } from "../lib/navigation.ts";
import { type View } from "../lib/view.ts";
import { agentEntry, age } from "../lib/work.ts";
import {
  freedText,
  plural,
  reasons,
  safeWorktrees,
  useWorktreeList,
  worktreeName as name,
  type Checked,
  type Result,
} from "../lib/worktrees.ts";
import { progressTone } from "../../shared/progress.ts";
import { type Agent } from "../../shared/schema/agents.ts";
import { type LinkedProject } from "../../shared/schema/projects.ts";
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
  const { filter } = useDucky();
  return (
    <WorktreeBoard check={useWorktreeList(true)} matches={filter.matches} />
  );
}

// The other projects whose pages show the same worktrees.
function useSharing(project?: LinkedProject, worktrees: Worktree[] = []) {
  const { projects = [], sources = [] } = useDucky().data;
  if (!project) return [];
  const shared = new Set(worktrees.flatMap((w) => w.sourceIds));
  return [
    ...projects.filter((p) => p.id !== project.id && shared.has(p.sourceId)),
    // Those without tasks have no page, but their worktrees are here too.
    ...sources.filter(
      (s) => shared.has(s.id) && !projects.some((p) => p.sourceId === s.id),
    ),
  ].map((p) => p.name);
}

// The worktrees of one project, or of all of them.
export function WorktreeBoard({
  check,
  matches,
  project,
}: {
  check: Checked;
  matches: (text: string) => boolean;
  project?: LinkedProject;
}) {
  const { data, open, show, worktrees } = useDucky();
  const { data: list, error } = check;
  const { results, select, ticked, dismiss } = worktrees.at(project?.id);
  const { from } = worktrees;
  const here = !!from && from.projectId === project?.id;
  const selected =
    list?.worktrees.filter((w) => w.removable && ticked.includes(w.id)) ?? [];
  const ids = selected.map((w) => w.id);
  const safe = safeWorktrees(list);
  const freed = here ? undefined : freedText(results);
  const only = !!project && !!list && list.worktrees.every((w) => w.main);
  const sharing = useSharing(project, list?.worktrees);
  const busy =
    from && !here
      ? `Ducky is still removing worktrees from ${
          from.projectId
            ? (data.projects?.find((p) => p.id === from.projectId)?.name ??
              "another project")
            : "the page Worktrees"
        }. Wait until it is done.`
      : undefined;
  const shown =
    list?.worktrees.filter((w) =>
      matches(
        [
          name(w),
          // It would match every row of the project.
          project ? undefined : w.project,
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
      {sharing.length > 0 && (
        <p className="muted">
          These worktrees are shared with {sharing.join(", ")}, because the
          repository is the same.
        </p>
      )}
      {error && (
        <div className="warning" role="alert">
          Cannot check the worktrees.{" "}
          {error instanceof Refused ? error.message : "Ducky did not answer."}{" "}
          {list && "Showing the last check. "}
          <button disabled={check.isFetching} onClick={() => check.refetch()}>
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
          <>
            <button
              className="primary"
              disabled={!!from}
              onClick={() =>
                show({
                  kind: "cleanUp",
                  worktrees: safe,
                  projectId: project?.id,
                })
              }
            >
              <Trash2 />
              Clean up {safe.length}
            </button>
          </>
        ) : (
          <p>
            {only
              ? "This project has no worktree other than its main checkout."
              : "No worktree is safe to remove."}
          </p>
        ))}
      {list && <Reason>{busy}</Reason>}
      {results.length > 0 && (
        <section>
          <h2>
            {here ? "Removing" : "Result"}
            <code>{results.length}</code>
            {!here && (
              <button className="textbtn ml-auto" onClick={dismiss}>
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
      {!list && !error && <Empty>Checking worktrees…</Empty>}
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
                    disabled={!!from}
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
                      disabled={!!from}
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
                      {!project && w.project + " · "}
                      {w.id}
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
          <Reason>{busy}</Reason>
          <button onClick={() => select(ids, false)}>Clear selection</button>
          <button
            className="primary"
            disabled={!data.csrf || !!from}
            onClick={() =>
              show({
                kind: "worktrees",
                worktrees: selected,
                projectId: project?.id,
              })
            }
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
