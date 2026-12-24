import { reviewLabel } from "../lib/labels.ts";
import { Checks, Empty, Status } from "../components/ui.tsx";
import { type Open } from "../lib/navigation.ts";
import {
  approvedFilter,
  isApproved,
  label,
  prAgents,
  prEntry,
  pullRepository,
} from "../lib/work.ts";
import { repositoryOf } from "../../shared/links.ts";
import { type Agent, type PR, type Snapshot } from "../../shared/schema.ts";

function AgentCount({ agents = [] }: { agents?: Agent[] }) {
  const running = agents.filter((a) => a.status === "running").length;
  return (
    <Status tone={running ? "running" : "idle"}>
      {agents.length
        ? agents.length + (agents.length === 1 ? " agent" : " agents")
        : "No agents"}
      {running > 0 && ` · ${running} running`}
    </Status>
  );
}

export function Pulls({
  data,
  list,
  open,
}: {
  data: Snapshot;
  list: PR[];
  open: Open;
}) {
  const several = list.some((p) => pullRepository(repositoryOf(p.url), data));
  const agents = prAgents(data);
  return list.length ? (
    list.map((p) => (
      <button
        key={p.url}
        className={"row pull" + (several ? " named" : "")}
        onClick={() => open(prEntry(p))}
      >
        <code>
          <span>{pullRepository(repositoryOf(p.url), data)}</span> #{p.number}
        </code>
        <b>{p.title}</b>
        <AgentCount agents={agents.get(p.url)} />
        <Checks pr={p} />
        <span className={"review " + p.review}>
          {p.draft ? "Draft" : reviewLabel[p.review]}
        </span>
      </button>
    ))
  ) : (
    <Empty>No pull requests here.</Empty>
  );
}

export function PullRequests({
  data,
  list,
  query,
  matches,
  open,
}: {
  data: Snapshot;
  list: PR[];
  query: string;
  matches: (text: string) => boolean;
  open: Open;
}) {
  return (
    <>
      <p className="muted">
        Up to 50 authored and 50 review requests for each repository · Open PRs
      </p>
      <div className="panel">
        <Pulls
          data={data}
          list={list.filter((p) =>
            query === approvedFilter
              ? isApproved(p)
              : matches(
                  label(prEntry(p), data) +
                    " " +
                    p.title +
                    " " +
                    (p.ci ?? "") +
                    " " +
                    reviewLabel[p.review],
                ),
          )}
          open={open}
        />
      </div>
    </>
  );
}
