import {
  needsPull,
  reviewsHere,
  startPlace,
  unplannable,
} from "../../shared/state/start-words.ts";
import { LaunchButtons } from "./LaunchButtons.tsx";
import { useKept } from "../lib/forms.ts";
import { isWritten } from "../../shared/tasks.ts";
import { AcceptedWork, acceptedOf, OnlyNow } from "./AcceptedWork.tsx";
import { WorkFields } from "./WorkFields.tsx";
import { type NewWork } from "../lib/written.ts";
import { useState } from "react";
import { type Draft } from "./AgentActions.tsx";
import { AgentFields, useAgentChoice } from "./AgentFields.tsx";
import { plannedBot, useBotChoice } from "./BotChoice.tsx";
import { BotForm } from "./BotForm.tsx";
import { Cards, workCards } from "./Cards.tsx";
import { CommenterNote, useCommenter } from "./Commenter.tsx";
import { RefineFirst, useRefineFirst } from "./RefineFirst.tsx";
import { DesignStep, useDesignStep } from "./DesignStep.tsx";
import { useExistingAgent } from "./ExistingAgent.tsx";
import { ChosenAccount, LaunchDetails, useWorktree } from "./LaunchDetails.tsx";
import { SkillNotes, useSkills } from "./HarnessNotes.tsx";
import { LaunchNotes, RepairNotice } from "./LaunchNotes.tsx";
import { LaunchTitle } from "./LaunchTitle.tsx";
import { designerOf } from "../lib/new-agent.ts";
import { usePrompts } from "../lib/prompts.ts";
import { waitsInForm } from "../../shared/state/outside.ts";
import { useNextSteps } from "./NextSteps.tsx";
import { OutsideNotice, ReadInForm } from "./Outside.tsx";
import { firstOrchestrator } from "./OrchestratorSelect.tsx";
import { useSchedule } from "./Plans.tsx";
import { LongPrompts, PromptProblem, Prompts } from "./Prompts.tsx";
import { usedAccounts } from "../../shared/quotas.ts";
import { RunDefaults, startOfRun } from "./RunDefaults.tsx";
import { runFrom, type RunPlace } from "./RunProject.tsx";
import { AlreadyPlanned, AlreadyThere } from "./TaskPlans.tsx";
import { RelatedOption } from "./TaskState.tsx";
import { Team } from "./Team.tsx";
import { useDetour } from "./useDetour.ts";
import { useReading } from "./useOutside.ts";
import { useWhichComputer } from "./WhichComputer.tsx";
import { Who } from "./Who.tsx";
import { useDucky } from "../lib/ducky.ts";
import { repairProblem } from "../lib/health.ts";
import { lessonProblem } from "../../shared/state/lessons.ts";
import { type Awaited } from "../lib/plans.ts";
import { useTask } from "../lib/task.ts";
import { designJob } from "../../shared/designs.ts";
import {
  firstBot,
  firstSteps,
  offeredBots,
  requestOf,
  reviewGoes,
  type StartCall,
  usesFor,
} from "../../shared/start-build.ts";
import { mostUseful, outsideUses } from "../../shared/uses.ts";
import {
  blockers,
  linkedTasks,
  sourceProblem,
  type Entry,
} from "../../shared/state/work.ts";
import { criteriaOf } from "../../shared/criteria.ts";
import {
  canFixFeedback,
  lacksInstructions,
  taskWriters,
} from "../../shared/launch.ts";
import { repositoryOf, taskPRs } from "../../shared/links.ts";
import { canPlan } from "../../shared/plans.ts";
import { type Agent } from "../../shared/schema/agents.ts";
import {
  instructionLimit,
  type LaunchRequest,
} from "../../shared/schema/launch.ts";
import { kindFor, kinds, type KindId } from "../../shared/schema/kinds.ts";
import { profileOf, type ProfileId } from "../../shared/schema/profiles.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { type PR } from "../../shared/schema/pulls.ts";
import { type Action } from "../../shared/schema/runs.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { type Task } from "../../shared/schema/tasks.ts";
import { type OrchestratorId } from "../../shared/schema/tools.ts";
import { refusesFork } from "../../shared/testing.ts";
import { twoTools } from "../../shared/workflows-bots.ts";

// A start that the owner confirmed: the request that the service wrote, and what it is about.
export type Sent = {
  call: StartCall;
  // The first agent that starts.
  first: LaunchRequest;
  awaited?: Awaited;
};

type AgentProps = {
  data: Snapshot;
  // Why nothing can start now, because of another click.
  off?: string;
  cancel: () => void;
  // The tools that know the project and are answering.
  tools: OrchestratorId[];
} & (
  | {
      project: DuckyProject;
      initialTask?: Task;
      draft: Draft;
      // What the owner writes here, in place of a task of a list.
      work?: NewWork;
      // The last read of the project failed, so its lists are empty.
      unread: boolean;
      // The agents of every project.
      agents: Agent[];
      submit: (value: Sent) => void;
    }
  | {
      entry: Entry;
      // The project of the task, when there is one. Its bots do the work.
      home?: DuckyProject;
      place: RunPlace;
      submit: (value: Extract<Action, { type: "start" }>) => void;
    }
);

export function NewAgent(props: AgentProps) {
  const { data, off, cancel } = props;
  const project = "project" in props ? props.project : undefined;
  const entry = "entry" in props ? props.entry : undefined;
  const draft = "draft" in props ? props.draft : undefined;
  const work = "work" in props ? props.work : undefined;
  const outside = "place" in props ? props.place : undefined;
  const { data: overview, loading } = useDucky();
  // Without it, the run has no bot and the form asks for its work.
  const home = "home" in props ? props.home : project;
  const from = runFrom(outside, entry, data, project ?? home);
  const unplaced = !!outside && !from.id;
  const outage = sourceProblem(outside?.at);
  const source = draft?.source;
  const plan = draft?.plan;
  const challenge = draft?.challenge;
  const { lessons: learned, repair: broken } = draft ?? {};
  const accepted = acceptedOf(draft);
  // What a repair or the rules of the project never ask for.
  const noTask = !!(broken || learned);
  const unread = "unread" in props && props.unread;
  // Kept, because the title needs it also when the project cannot be read.
  const [initialTask] = useState(
    "initialTask" in props ? props.initialTask : undefined,
  );
  const ofProject = (p: PR) =>
    repositoryOf(p.url) === project?.repository.toLowerCase();
  const sourcePR =
    source?.kind === "PR"
      ? source.value
      : plan && !plan.request.taskId
        ? data.prs.find(
            (p) => p.number === plan.request.prNumber && ofProject(p),
          )
        : undefined;
  const linked = source?.kind === "Agent" ? linkedTasks(source, data) : [];
  const [taskId, setTaskId] = useKept(
    "taskId",
    () =>
      (plan
        ? plan.request.taskId
        : source
          ? linked.length === 1
            ? linked[0].id
            : undefined
          : initialTask?.id) ?? "",
  );
  // Only what opens the form names a pull request.
  const [number, setNumber] = useKept(
    "number",
    plan?.request.prNumber ?? sourcePR?.number ?? draft?.prNumber,
  );
  const existing = useExistingAgent({
    ...{ project, data, draft, taskId },
    pr: sourcePR,
  });
  const { agent, fixing, reuse } = existing;
  const at = useWhichComputer({
    ...{ agent, draft, project, sourceId: from.id, tools: props.tools },
  });
  const { computer, tools } = at;
  const accountsAt = { ...from.accounts, ...at.where };
  // The author of a pull request fixes its conflicts as itself, without a bot.
  const alone = fixing && reuse;
  // What the button that opened the form asks for, if it says it.
  const wanted = draft?.profile;
  const detail = useTask(work ? undefined : project, taskId);
  const prs = (
    sourcePR ? data.prs : (detail.data?.prs ?? taskPRs(taskId, data))
  ).filter(ofProject);
  const pr = prs.find((p) => p.number === number);
  const opened = {
    ...{ project, number, pr, reuse, wanted },
    ...{ repairs: !!broken, applies: !!learned },
  };
  const usesOf = (kind: KindId) => usesFor(kind, opened);
  const offered = offeredBots(overview, home?.sourceId, opened);
  const chosen = useBotChoice({
    name: "bot",
    ...{ sourceId: home?.sourceId, place: accountsAt, tools },
    enabled: !!home && !reuse && !existing.undecided,
    // The owner chooses between several, except for conflicts.
    initial: plan
      ? plannedBot(plan.request, overview.bots)
      : fixing
        ? offered[0]
        : firstBot(offered),
  });
  const { picked } = chosen;
  // What the owner chose, which another bot may not be able to do.
  const [chosenUse, setUse] = useKept("use", outside?.kept.current.use);
  const uses: readonly ProfileId[] =
    wanted || !picked
      ? []
      : [
          ...new Set([
            // A plan keeps what it had, also when no bot can start it any more.
            ...(plan && picked.planned ? [plan.request.profile] : []),
            ...usesOf(picked.kind),
          ]),
        ];
  const planned = picked?.planned && plan?.request.profile;
  const use =
    wanted ??
    (chosenUse && uses.includes(chosenUse)
      ? chosenUse
      : planned || mostUseful(uses, pr));
  // Without a bot, a task has all of them.
  const plainUse = chosenUse ?? "auto";
  const [opening] = useState(() => firstOrchestrator(tools));
  const run = useAgentChoice({
    // No account or tool of another project stays.
    name: "run " + (from.id ?? ""),
    ...{ tools, place: accountsAt },
    enabled: !home && !!from.id,
    initial: () => startOfRun(plainUse, opening),
  });
  const choice = home ? chosen.choice : run;
  const { orchestrator } = choice.value;
  const [includeRelated, setIncludeRelated] = useKept(
    "includeRelated",
    plan?.request.includeRelated ?? false,
  );
  // Null until the owner writes, when the service has words for this pull request.
  const [written, setInstructions] = useKept<string | null>(
    "instructions",
    () =>
      plan?.request.instructions ??
      outside?.kept.current.text ??
      (entry?.kind === "PR" ? null : ""),
    { text: true },
  );
  const [subject] = useState(entry?.kind === "PR" ? entry.value : undefined);
  const first = usePrompts(
    written === null &&
      subject && {
        kind: "first",
        pull: { url: subject.url, headRefOid: subject.headRefOid },
      },
  );
  const instructions = written ?? first.prompts.at(0)?.text ?? "";
  const [requestId] = useKept("requestId", () => crypto.randomUUID(), {
    text: true,
  });
  const settled = broken
    ? repairProblem(broken, overview, requestId)
    : learned && lessonProblem(learned, overview, requestId);
  const task = data.tasks.find((t) => t.id === taskId);
  const target = entry?.kind === "Task" ? entry.value : task;
  // An agent that is reused has its own setup, so it can also work without a bot.
  const asksUse = reuse && !wanted && !offered.length && !picked;
  const profile = home && !asksUse ? use : plainUse;
  const selected = profile && profileOf(profile);
  const solving = profile === "conflict-fixer";
  const unsafePR =
    pr &&
    ((selected?.pushes && !canFixFeedback(pr)) ||
      (sourcePR && sourcePR.headRefOid !== pr.headRefOid) ||
      (solving && sourcePR && sourcePR.baseRefName !== pr.baseRefName));
  const fork = pr && refusesFork(profile, pr);
  const open = (target && blockers(target))?.open ?? [];
  const others = data.tasks.filter(
    (t) => !t.completed && t.id !== taskId && !open.some((o) => o.id === t.id),
  );
  const can = firstSteps(opened, { profile, task });
  const design = useDesignStep({
    ...{ project, computer, tools, planned: plan?.request },
    offered: can.design,
  });
  const plannable =
    !!project &&
    !reuse &&
    !challenge &&
    !noTask &&
    (!profile || canPlan(profile));
  const schedule = useSchedule({
    plan,
    plannable,
    agents: "agents" in props ? props.agents : [],
    prs: data.prs.filter(ofProject),
    tasks: [...open, ...others],
  });
  const refine = useRefineFirst({
    ...{ project, profile, later: schedule.planning || !!plan },
    offered: can.refine && plannable,
    task: work ? { criteria: criteriaOf(work.text) } : detail.data?.task,
  });
  const worktree = useWorktree({
    ...{ project, pr, orchestrator, computer },
    // A planned agent always gets a new worktree.
    offered: !!project && !reuse && !schedule.planning && !refine.on,
    ready: !existing.checking,
    separate: !!plan?.request.prNumber && !plan.request.worktreeId,
  });
  const goes = project && reviewGoes(profile, pr, overview);
  const posting = goes === "pull" && chosen.posting;
  const commenting = useCommenter(project?.id, posting);
  const { comments, poster } = commenting;
  const setup = agent
    ? { provider: agent.provider, orchestrator: agent.orchestrator }
    : choice.value;
  const common = {
    ...{ requestId, ...setup },
    profile: profile ?? "auto",
    bot: alone ? undefined : chosen.bot,
    instructions,
  };
  const global = {
    ...common,
    taskId: entry?.kind === "Task" ? entry.value.id : undefined,
  };
  const request =
    project &&
    profile &&
    (task || sourcePR || noTask) &&
    (!sourcePR || (pr && !unsafePR)) &&
    (!reuse || agent) &&
    requestOf(
      {
        ...{ requestId, profile, bot: common.bot, setup, instructions },
        ...{ computer, includeRelated, comments, worktreeId: worktree.id },
        design: design.on ? "first" : challenge,
        ...{ repair: broken?.commit, lessons: learned?.id },
        ...{ cleanup: draft?.cleanup, existingAgentId: agent?.id },
      },
      { project, task, pr },
    );
  const next = useNextSteps(project, request || undefined, design.on, plan);
  const { designer, undesigned } = design;
  const designing = request ? design.requestFor(request) : undefined;
  const asking = usePrompts<StartCall["kind"] | "action">(
    first.waits
      ? undefined
      : !project
        ? {
            ...{ kind: "run", computer },
            request: { ...global, type: "start", sourceId: from.id },
          }
        : request && !next.missing && !work?.missing
          ? {
              ...{ kind: "start", launch: request, designer: designing },
              ...{ undesigned, team: next.asked, refine: refine.on },
              awaited: schedule.awaited?.condition,
              ...{ replaces: plan?.id, challenges: challenge?.design.id },
              written: work?.request,
            }
          : undefined,
  );
  const { call, prompts } = asking;
  const skills = useSkills({
    ...{ ...at.where, sourceId: home?.sourceId ?? from.id },
    designer: design.on && { ...designer, start: designing },
    worker: !reuse &&
      (picked || !home) && { ...chosen, choice, start: profile && common },
    later: next.team,
  });
  const required =
    (!project && !global.taskId) ||
    (!design.on && lacksInstructions({ ...common, instructions: "" }));
  // A message to an agent needs only what to do.
  const optional = reuse && (!!wanted || !offered.length);
  const lostPR = !pr && !!number;
  const pullProblem = sourcePR
    ? (lostPR || unsafePR) &&
      "This PR changed or is unavailable. " +
        (fixing
          ? "Refresh Ducky, then open this form again."
          : "Reopen it before continuing.")
    : unsafePR
      ? "This work needs a verified PR branch in this repository."
      : lostPR &&
        !loading &&
        !(taskId && detail.isPending) &&
        `Pull request #${number} is not available any more.`;
  // The task of a plan can be gone. Otherwise what opens the form has it.
  const asksTask =
    source?.kind === "Agent" ||
    (plan &&
      !sourcePR &&
      !loading &&
      !unread &&
      (plan.request.taskId
        ? !data.tasks.some((t) => t.id === plan.request.taskId)
        : !number));
  const clash = challenge
    ? picked &&
      twoTools(
        { name: designerOf(challenge, overview), ...challenge.design.designer },
        { name: chosen.name ?? "the bot", orchestrator },
      )
    : design.conflictWith(chosen.name ?? "the builder", choice);
  const unconfirmed = target && waitsInForm(target, overview, reuse);
  // Each reason why nothing can start, the first ones first.
  const reasons: [applies: unknown, reason?: string][] = [
    [unread, "Ducky could not read this project."],
    [settled, settled],
    [unplaced, "Choose a project."],
    [outage, outage],
    [existing.checking, "Looking for its author…"],
    [reuse && !agent, "Choose an agent."],
    [
      // A plan for a pull request can have no task.
      project && !sourcePR && !task && (loading || asksTask || taskId),
      loading
        ? "Reading the tasks…"
        : asksTask
          ? "Choose a task."
          : "This task is not in the project any more.",
    ],
    [unsafePR || lostPR, "The pull request changed or is unavailable."],
    [work?.missing, work?.missing],
    [unconfirmed, "Read and confirm its text first."],
    [!alone && chosen.stale, "Check your teammate first."],
    [
      home && (!profile || (!picked && !optional)),
      reuse
        ? "Choose what it does."
        : offered.length
          ? "Choose a teammate."
          : "Create a bot first.",
    ],
    [!pr && selected?.requiresPR, needsPull],
    [fork, "This work cannot start for a fork."],
    [!reuse && choice.blocked, choice.blocked],
    ...design.reasons,
    [refine.reason, refine.reason],
    [skills.problem, skills.problem],
    [clash, "They need the same tool."],
    [schedule.problem, schedule.problem],
    [first.waits, "Preparing the prompts…"],
    [required && !instructions.trim(), "Write what it must do."],
    [prompts.some((p) => p.excess > 0), "A prompt is too long."],
    [
      project && !sourcePR && !noTask && !work && detail.isPending,
      "Checking the references of the task…",
    ],
    [worktree.checking, "Looking for its worktree…"],
    [
      posting && !comments,
      poster.isFetching
        ? "Checking who posts the review…"
        : "Ducky does not know who posts the review.",
    ],
    [
      next.missing,
      next.commenting.poster.isError
        ? "The next steps are not ready."
        : "Preparing the next steps…",
    ],
    [
      !call,
      asking.problem ? "The prompts are not ready." : "Preparing the prompts…",
    ],
  ];
  const reason = reasons.find(([applies]) => applies)?.[1];
  // What waits for the owner in Details.
  const needs =
    (!reuse && from.id && choice.problem) ||
    (design.on && design.designer.choice.problem) ||
    clash ||
    (posting && poster.isError && "commenter") ||
    (schedule.planning && !loading && schedule.problem) ||
    undefined;
  const { away, form, leaveTo, back } = useDetour<
    "bot" | "designer" | "outside" | "prompts" | "refine"
  >();
  const [tab, setTab] = useState("start");
  const reading = useReading(() => leaveTo("outside"));
  function submit() {
    if ("entry" in props) {
      if (call?.kind === "action") props.submit(call.request);
    } else if (call && call.kind !== "action" && request)
      props.submit({
        ...{ call, awaited: schedule.awaited },
        first: (call.kind === "design" && designing) || request,
      });
  }
  // Who gets the work, if it has a name.
  const mate = design.on ? design.name : reuse ? existing.name : chosen.name;
  const accounts = usedAccounts(
    [...(design.on ? [design.designer.choice] : []), choice],
    agent,
  );
  const author = {
    name: chosen.name ?? "The agent",
    picture: (chosen.live ?? picked)?.picture,
  };
  const content = (
    <>
      <LaunchTitle
        project={from.name}
        number={number}
        pr={pr ?? sourcePR}
        task={target ?? (source || plan ? undefined : initialTask)}
        entry={entry}
        draft={draft}
        name={mate}
        use={!home || design.on ? undefined : profile}
      />
      <RepairNotice broken={broken} />
      <AcceptedWork draft={draft} />
      {target && unconfirmed && (
        <OutsideNotice task={target} read={() => reading.read(target.id)} />
      )}
      <AlreadyPlanned task={target} except={plan} />
      {project && schedule.planning && (
        <AlreadyThere
          project={project}
          task={task}
          pr={pr}
          condition={schedule.awaited?.condition}
        />
      )}
      <fieldset>
        {outside?.field}
        {asksTask && (
          <label>
            Task
            <select
              value={taskId}
              onChange={(e) => {
                setTaskId(e.target.value);
                setNumber(undefined);
                setIncludeRelated(false);
              }}
            >
              <option value="">Choose a task</option>
              {data.tasks.map((t) => (
                <option key={t.id} value={t.id}>
                  {isWritten(t.id) ? t.title : `${t.title} · ${t.id}`}
                </option>
              ))}
            </select>
          </label>
        )}
        {work && <WorkFields work={work} />}
        {at.field}
        {home ? (
          <Who
            existing={existing}
            chosen={chosen}
            offered={offered}
            wanted={wanted}
            onPR={!!number}
            onDesign={!!challenge}
            repairs={broken?.branch}
            writes={learned && accepted}
            uses={asksUse ? outsideUses : uses}
            use={asksUse ? plainUse : use}
            setUse={setUse}
            create={() => leaveTo("bot")}
          />
        ) : (
          <Cards
            legend="What does the agent do?"
            cards={workCards(outsideUses, plainUse, (id) => {
              setUse(id);
              if (outside) outside.kept.current.use = id;
              run.fill(startOfRun(id, orchestrator), true);
            })}
          />
        )}
        <SkillNotes {...skills} />
        {design.offered && (
          <DesignStep
            step={design}
            builder={author}
            create={() => leaveTo("designer")}
          />
        )}
        <RefineFirst refine={refine} create={() => leaveTo("refine")} />
        {next.offered ? (
          <Team {...{ accepted, author, next }} on={at.name} />
        ) : (
          next.on &&
          !picked &&
          !number &&
          !reuse &&
          offered.some((b) =>
            taskWriters.some((p) => usesOf(b.kind).includes(p.id)),
          ) && (
            <p className="muted">
              Choose a teammate to see who continues the work.
            </p>
          )
        )}
        <LaunchNotes
          {...{ accounts, agent, profile }}
          request={request || undefined}
          unchecked={detail.isError ? () => void detail.refetch() : undefined}
          problem={(!unread && pullProblem) || undefined}
          goOn={plan && !sourcePR ? () => setNumber(undefined) : undefined}
          fork={!!fork}
          shared={!!challenge || (!!worktree.id && !worktree.checking)}
          later={schedule.planning}
        />
        {clash && (
          <p role="alert" className="waiting">
            {clash}
            {challenge && " Change the tool in Details."}
          </p>
        )}
        {posting && <CommenterNote {...commenting} short />}
        {goes === "ducky" && <p>{reviewsHere()}</p>}
        {(!work || design.on) && (
          <label className="notes">
            <span>
              {design.on
                ? `Which direction should ${design.name} take?`
                : `Something ${mate ?? "the agent"} should know?`}{" "}
              <small>{required ? "Required" : "Optional"}</small>
            </span>
            <textarea
              placeholder={
                design.on
                  ? "The approach you expect, or one to avoid…"
                  : "A constraint, a file or a link…"
              }
              value={design.on ? design.direction : instructions}
              maxLength={
                project ? instructionLimit.project : instructionLimit.global
              }
              onChange={({ target: { value } }) => {
                if (outside) outside.kept.current.text = value;
                (design.on ? design.setDirection : setInstructions)(value);
              }}
            />
          </label>
        )}
        <LaunchDetails
          bot={picked && chosen}
          designer={
            design.on && design.designer.picked ? design.designer : undefined
          }
          choice={(home ? picked && !reuse : !unplaced) ? choice : undefined}
          agent={agent}
          worktree={worktree}
          schedule={project && schedule}
          postable={goes === "pull" && !!picked}
          place={
            !challenge && (reuse || worktree.id)
              ? undefined
              : startPlace({
                  base: sourcePR ? undefined : String(from.base),
                  challenges: !!challenge,
                  designs: !!design.on,
                })
          }
          first={open[0]?.id}
          needs={needs}
          fields={
            home ? undefined : (
              <>
                <AgentFields
                  choice={run}
                  setTool={(tool) => run.fill(startOfRun(plainUse, tool), true)}
                  use={<ChosenAccount choice={run} />}
                />
                <RunDefaults use={plainUse} choice={run} />
              </>
            )
          }
        >
          {unplaced && (
            <small>
              Choose a project to see its tool, accounts and models.
            </small>
          )}
          <OnlyNow draft={draft} />
          {project &&
            !reuse &&
            !challenge &&
            !noTask &&
            selected &&
            !plannable && <small>{unplannable(selected.use)}</small>}
          {task && !challenge && (
            <RelatedOption
              task={task}
              tasks={data.tasks}
              checked={includeRelated}
              onChange={setIncludeRelated}
            />
          )}
        </LaunchDetails>
        <PromptProblem {...asking} />
        <LongPrompts
          prompts={prompts}
          show={(id) => {
            setTab(id);
            leaveTo("prompts");
          }}
        />
        <LaunchButtons
          use={reuse ? "send" : home ? "start" : "run"}
          name={refine.on ? refine.name : mate}
          later={!!(schedule.planning || plan)}
          reason={reason}
          off={off}
          showPrompts={() => leaveTo("prompts")}
          {...{ cancel, submit }}
        />
      </fieldset>
    </>
  );

  const creatable = kinds
    .map((k) => k.id)
    .filter((id) => usesOf(id).length > 0);
  // The form stays on the page meanwhile, so it keeps what the owner wrote.
  return (
    <>
      {away === "bot" && home && (
        <>
          <h2>New bot</h2>
          <BotForm
            project={home}
            kinds={creatable}
            saved={(bot) => {
              // It is a new agent, also where one that exists was selected.
              existing.pick("");
              chosen.pick(bot);
              back(".cards input:checked:enabled");
            }}
            cancel={() => back()}
          />
        </>
      )}
      {away === "designer" && project && (
        <>
          <h2>New bot</h2>
          <BotForm
            project={project}
            kinds={[kindFor(designJob)]}
            saved={(bot) => {
              design.designer.pick(bot);
              back(".design-step input:checked:enabled");
            }}
            cancel={() => back()}
          />
        </>
      )}
      {away === "refine" && project && (
        <>
          <h2>New bot</h2>
          <BotForm
            {...{ project, kinds: refine.kinds }}
            saved={() => back(".refine-first input:checked:enabled")}
            cancel={() => back()}
          />
        </>
      )}
      {away === "outside" && <ReadInForm taskId={reading.asked} back={back} />}
      {away === "prompts" && (
        <Prompts
          prompts={prompts}
          shown={tab}
          show={setTab}
          empty={reason}
          waiting={asking.waits ? "The prompts are not ready yet." : undefined}
          back={() => back()}
        />
      )}
      <div ref={form} tabIndex={-1} hidden={!!away}>
        {content}
      </div>
    </>
  );
}
