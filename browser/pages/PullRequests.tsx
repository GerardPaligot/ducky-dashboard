import { Fragment } from "react";
import { useKeptFocus } from "../components/useKeptFocus.ts";
import { usesCode } from "../lib/services.ts";
import { CircleCheck, GitPullRequest } from "lucide-react";
import { useDucky } from "../lib/ducky.ts";
import { Refused } from "../lib/connection.ts";
import { since } from "../../shared/state/work.ts";
import { ClickNote, ClickState } from "../components/ClickNotes.tsx";
import { MergeButton } from "../components/Merge.tsx";
import {
  codePlaces,
  emptyLabel,
  reviewLabel,
} from "../../shared/state/labels.ts";
import { Checks, Empty, Status } from "../components/ui.tsx";
import { type Open } from "../lib/navigation.ts";
import { below, stacks } from "../../shared/stacks.ts";
import { type View } from "../lib/view.ts";
import { ReadTimes } from "../components/ReadTimes.tsx";
import { extraOf, useProjectPulls } from "../lib/known.ts";
import {
  approvedFilter,
  isApproved,
  key,
  label,
  prEntry,
  pullRepository,
} from "../../shared/state/work.ts";
import { prAgents, repositoryOf } from "../../shared/links.ts";
import { type Agent } from "../../shared/schema/agents.ts";
import { type PR } from "../../shared/schema/pulls.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";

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

type List = { data: Snapshot; list: PR[]; open: Open };

function Pull({
  pr,
  data,
  list,
  open,
  on,
  agents,
}: List & { pr: PR; on?: PR; agents?: Agent[] }) {
  const keys = [key(prEntry(pr))];
  const several = list.some((p) => pullRepository(repositoryOf(p.url), data));
  return (
    <>
      <div className="session">
        <button
          className={"row pull" + (several ? " named" : "")}
          onClick={() => open(prEntry(pr))}
        >
          <code>
            <span>{pullRepository(repositoryOf(pr.url), data)}</span> #
            {pr.number}
          </code>
          <b>
            {pr.title}
            {on && <small>on #{on.number}</small>}
          </b>
          <AgentCount agents={agents} />
          <Checks pr={pr} />
          <ClickState on={keys}>
            <span className={"review " + pr.review}>
              {pr.draft ? "Draft" : reviewLabel[pr.review]}
            </span>
          </ClickState>
        </button>
        <MergeButton pr={pr} />
      </div>
      <ClickNote on={keys} small />
    </>
  );
}

const none = "No pull requests here.";

const None = ({ data }: { data: Snapshot }) => (
  <Empty>
    {data.prs.length ? none : emptyLabel(none, data, ...codePlaces())}
  </Empty>
);

export function Pulls(props: List) {
  const agents = prAgents(props.data);
  return props.list.length ? (
    props.list.map((pr) => (
      <Pull key={pr.url} pr={pr} agents={agents.get(pr.url)} {...props} />
    ))
  ) : (
    <None data={props.data} />
  );
}

// `list` holds the rows to show. A stack is known from every pull request.
export function StackedPulls(props: List) {
  const { data, list } = props;
  if (!list.length) return <None data={props.data} />;
  const agents = prAgents(data);
  return stacks(data.prs).map((stack) => {
    const shown = stack.filter((pr) => list.includes(pr));
    if (!shown.length) return;
    const [first] = stack;
    const rows = shown.map((pr) => (
      <Pull
        key={pr.url}
        pr={pr}
        on={below(pr, data.prs)}
        agents={agents.get(pr.url)}
        {...props}
      />
    ));
    if (stack.length === 1) return rows;
    const count =
      shown.length < stack.length
        ? `${shown.length} of ${stack.length}`
        : stack.length;
    return (
      <div className="stack" role="group" key={first.url}>
        <p>
          Stack · {count} pull requests · Merge{" "}
          {shown[0] === first ? "from the top" : `#${first.number} first`}
        </p>
        {rows}
      </div>
    );
  });
}

// Pull requests of a repository that nothing at work has are only counted here, until
// a page asks for them.
function pullCount(data: Snapshot) {
  const here = Map.groupBy(data.prs, (pr) => repositoryOf(pr.url));
  const total = new Map<string | undefined, number>(
    [...here].map(([repository, prs]) => [repository, prs.length]),
  );
  for (const { projectId, pulls } of extraOf(data).counts ?? []) {
    const project = data.projects?.find((p) => p.id === projectId);
    if (!project || !pulls) continue;
    const repository = project.repository.toLowerCase();
    total.set(repository, Math.max(total.get(repository) ?? 0, pulls.count));
  }
  return [...total.values()].reduce((sum, count) => sum + count, 0);
}

const reviewing = ({ prs }: Snapshot) =>
  prs.filter(
    (p) =>
      p.reviewRequestedFromMe ||
      p.review === "requested" ||
      p.review === "changes",
  );

function PullRequests({ list }: { list: PR[] }) {
  const { data, filter, open } = useDucky();
  const { query, matches } = filter;
  const answers = useProjectPulls(data.projects, true);
  const waiting = answers.some((a) => !a.data && !a.failed);
  const unread = waiting || answers.some((a) => a.failed);
  const shown = list.filter((p) =>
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
  );
  const asked = data.reviews;
  // A pull request that is merged leaves the list with its button.
  const focus = useKeptFocus<HTMLDivElement>(".panel");
  return (
    <div {...focus}>
      <p className="muted">
        Up to 50 authored and 50 review requests for each repository · Open PRs
      </p>
      <ReadTimes
        times={answers.map(({ project, data, failed }) => ({
          ...{ id: project.id, name: project.name, failed },
          ...{ readAt: data?.readAt, waiting: !data },
        }))}
      />
      {answers.map(({ project, data, failed, error, retry }) => (
        <Fragment key={project.id}>
          {failed && (
            <div className="warning" role="alert">
              {project.name} · Cannot read its pull requests.{" "}
              {error instanceof Refused
                ? error.message
                : "Ducky did not answer."}{" "}
              <button onClick={retry}>Retry</button>
            </div>
          )}
          {data?.problem && (
            <p className="warning">
              {project.name} · {data.problem}
            </p>
          )}
        </Fragment>
      ))}
      {asked?.problem && (
        <p className="warning">
          Review requests · {asked.problem}{" "}
          {asked.readAt &&
            `Ducky shows those that it read ${since(asked.readAt)}.`}
        </p>
      )}
      {asked?.more && (
        <p className="muted">
          More than 100 pull requests ask for your review. Ducky shows the 100
          updated last.
        </p>
      )}
      <div className="panel" tabIndex={-1}>
        {shown.length || !unread ? (
          <StackedPulls data={data} list={shown} open={open} />
        ) : (
          waiting && <Empty>Reading pull requests…</Empty>
        )}
      </div>
    </div>
  );
}

export const pullRequests: View<"Pull requests"> = {
  name: "Pull requests",
  hidden: (data) => !usesCode(data),
  icon: GitPullRequest,
  group: "Delivery",
  count: pullCount,
  filter: true,
  Content: () => <PullRequests list={useDucky().data.prs} />,
};

export const reviews: View<"Reviews"> = {
  name: "Reviews",
  hidden: (data) => !usesCode(data),
  icon: CircleCheck,
  count: (data) => data.prs.filter((p) => p.reviewRequestedFromMe).length,
  filter: true,
  Content: () => <PullRequests list={reviewing(useDucky().data)} />,
};
