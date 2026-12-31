import { useOff } from "../lib/clicking.ts";
import { ClickNote, ClickState } from "./ClickNotes.tsx";
import { codeName } from "../../services/index.ts";
import {
  ArrowUpRight,
  CircleDashed,
  CircleX,
  RotateCcw,
  Wrench,
} from "lucide-react";
import { useEffect, useRef } from "react";
import {
  healthItem,
  healthLabel,
  healthOf,
  redOf,
  repairOf,
  type Red,
  type Repair,
} from "../../shared/health.ts";
import { agentIdOf } from "../../shared/launches.ts";
import { type Health } from "../../shared/schema/health.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { useDucky } from "../lib/ducky.ts";
import { repairText } from "../lib/health.ts";
import {
  age,
  agentEntry,
  ago,
  prEntry,
  projectProblem,
  runEntry,
  key,
  branchEntry,
} from "../../shared/state/work.ts";
import { Reason, Status, ActButton } from "./ui.tsx";
import { useKeptFocus } from "./useKeptFocus.ts";

// The others are on the page of the code service.
const mostChecks = 6;

const Link = ({ href, children }: { href: string; children: string }) => (
  <a href={href} target="_blank" rel="noreferrer">
    {children}
  </a>
);

// Since which change a branch is not green, and which checks failed.
export function Failure({ red }: { red: Red }) {
  const { at, number, orEarlier, title, url } = red.since;
  const checks = red.kind === "broken" ? red.checks : [];
  const more = checks.length - mostChecks;
  return (
    <>
      <p>
        {red.kind === "broken"
          ? "Its checks fail since "
          : "Its checks did not pass since "}
        {number ? "the merge of " : "the commit "}
        <Link href={url}>{(number ? `#${number} ` : "") + title}</Link>,{" "}
        {age(at) === "now" ? "just now" : ago(at)}
        {orEarlier && ", or earlier"}.
      </p>
      {checks.length > 0 && (
        <ul aria-label="Failed checks">
          {checks.slice(0, mostChecks).map(({ name, url }, i) => (
            <li key={i}>
              <CircleX className="failed" aria-hidden />
              {url ? <Link href={url}>{name}</Link> : <span>{name}</span>}
            </li>
          ))}
          {more > 0 && <li>and {more} more</li>}
        </ul>
      )}
      {red.kind === "untested" && red.reason && <p>{red.reason}</p>}
    </>
  );
}

// Who repairs it, and where to follow it.
function Repairing({ repair }: { repair: Repair }) {
  const { data, open, pulls } = useDucky();
  const { launch, pull, state } = repair;
  const agent = data.agents.find((a) => a.id === agentIdOf(launch));
  const run = data.workflows?.runs.find((r) => r.id === launch.requestId);
  const pr = pull && pulls.find((p) => p.url === pull.url);
  return (
    <>
      <Status tone={state === "open" ? "waiting" : "running"}>
        {repairText(repair)}
      </Status>
      <div className="health-actions">
        {pr && (
          <button className="secondary" onClick={() => open(prEntry(pr))}>
            Open #{pr.number}
          </button>
        )}
        {agent && (
          <button className="secondary" onClick={() => open(agentEntry(agent))}>
            Open its agent
          </button>
        )}
        {run && (
          <button className="secondary" onClick={() => open(runEntry(run))}>
            See its workflow
          </button>
        )}
      </div>
    </>
  );
}

function Actions({ health, project }: { health: Health; project: string }) {
  const { data, show } = useDucky();
  const { branch, repository, state } = health;
  const problem = projectProblem({ id: project }, data);
  const on = [key(branchEntry(health))];
  const off = useOff(on);
  if (state.kind === "untested" && !state.rerun)
    return (
      <p className="muted">{codeName(repository)} cannot run them again.</p>
    );
  return (
    <>
      <ClickState on={on} />
      <div className="health-actions">
        {state.kind === "broken" ? (
          <ActButton
            className="primary"
            disabled={!!problem}
            off={off}
            onClick={() => show({ kind: "launch", repair: health })}
          >
            <Wrench />
            Fix {branch}
          </ActButton>
        ) : (
          <ActButton
            className="primary"
            off={off}
            onClick={() => show({ kind: "rerun", health, projectId: project })}
          >
            <RotateCcw />
            Run the checks again
          </ActButton>
        )}
      </div>
      <Reason projectId={project}>
        {(state.kind === "broken" && problem) || off}
      </Reason>
      <ClickNote on={on} />
    </>
  );
}

// Says that the default branch of a project is broken or was not tested. Nothing when
// it passed or runs.
export function BranchHealth({ project }: { project: DuckyProject }) {
  const { arrived, data, spot } = useDucky();
  const notice = useRef<HTMLElement>(null);
  const focus = useKeptFocus<HTMLDivElement>(".health");
  const item = healthItem(project.repository);
  useEffect(() => {
    if (spot !== item) return;
    notice.current?.focus({ preventScroll: true });
    notice.current?.scrollIntoView();
    arrived();
  }, [spot]);
  const health = healthOf(project.repository, data);
  const red = health && redOf(health);
  if (!health || !red) return null;
  const label = healthLabel(health, red);
  const repair = repairOf(health, data);
  const tone = red.kind === "broken" ? "failed" : "waiting";
  const Icon = red.kind === "broken" ? CircleX : CircleDashed;
  return (
    <div {...focus}>
      <section
        className={"health " + tone}
        aria-label={label}
        tabIndex={-1}
        ref={notice}
      >
        <h2>
          <Icon className={tone} aria-hidden />
          {label}
          <a href={health.url} target="_blank" rel="noreferrer">
            {codeName(project.repository)} <ArrowUpRight />
          </a>
        </h2>
        <Failure red={red} />
        {health.late && (
          <p className="waiting">
            {codeName(project.repository)} does not answer. Ducky read this{" "}
            {age(health.readAt) === "now"
              ? "less than a minute ago"
              : ago(health.readAt)}
            .
          </p>
        )}
        {repair ? (
          <Repairing repair={repair} />
        ) : (
          <Actions health={health} project={project.id} />
        )}
      </section>
    </div>
  );
}
