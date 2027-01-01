// What follows a design without a click: the Chief of Staff reads it, its changes go to the
// designer, the builder starts once it is approved, and a design that cannot work comes
// back. `shared/approval.ts` says what is next, and `designs.ts` starts the builder.
import { type Services } from "./services.ts";
import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { fillApproval, nextOf, openReturn } from "../shared/approval.ts";
import {
  changeMessage,
  goOnMessage,
  returnMessage,
} from "../shared/designs.ts";
import { designAdvice, wentLate } from "../shared/later.ts";
import { type Later } from "../shared/schema/later.ts";
import { createMayPass } from "./late.ts";
import { launchPrompt } from "../shared/launch.ts";
import {
  type Design,
  type DesignCheck,
  type DesignHold,
  type DesignReturn,
} from "../shared/schema/designs.ts";
import {
  type Assignment,
  type LaunchRequest,
} from "../shared/schema/launch.ts";
import { type Run } from "../shared/schema/workflows.ts";
import { pausedReason, resumedAt } from "../shared/services.ts";
import { type Agents } from "./agents.ts";
import { chiefFor } from "./blocks.ts";
import { approverIn, decisionOn, leadsDesign } from "./decisions.ts";
import { type DesignEngine, outsideDesigns } from "./designs.ts";
import { hashOf, newKey } from "./leads.ts";
import {
  agentHours,
  awayTimes,
  createOwnerTime,
  heldSince,
  timeOf,
  whyHeldTooLong,
  whyOverdue,
  workOf,
} from "./overdue.ts";
import { type Catalog, type Directory } from "./orchestrators/index.ts";
import { heardBy, toTalk, type Launcher } from "./slots-launchers.ts";
import { type Stores } from "./storage/index.ts";
import { isAtWork } from "./turns.ts";
import { type Next } from "./workflows-types.ts";
import { type createWorkflows } from "./workflows.ts";
import { type ListedFor } from "./workflows-check.ts";
import { alone } from "./worktrees.ts";

// How long a start or a message can meet only errors before the owner decides.
const triesFor = 60 * 60_000;

const now = () => new Date().toISOString();

// What a look at a design found: what it waits for, why the owner decides, or that there is
// more to do at once. `yours` when only the owner can end what holds it back.
type Held = { hold?: DesignHold; yours?: boolean };
type Found = Held | { you: string } | "again";

const unseen: Found = {
  hold: { note: "Ducky cannot check this design.", unseen: true },
};

type Seen = Awaited<ReturnType<DesignEngine["find"]>>;

export function createApprovals(
  services: Pick<Services, "computers" | "disk" | "whyClick" | "writtenTasks">,
  stores: Stores,
  designEngine: Pick<DesignEngine, "approve" | "find" | "whyBlocked">,
  {
    launchFor,
    returns: { canReturn, isSettled, next: nextReturn },
    start,
    talking,
    turnOf,
  }: Pick<
    ReturnType<typeof createWorkflows>,
    "launchFor" | "returns" | "start" | "talking" | "turnOf"
  >,
  linkedAgents: Agents["linkedAgents"],
  address: () => string,
  { isGone }: Pick<typeof outsideDesigns, "isGone"> = outsideDesigns,
) {
  const { checks, designs, projects, workflows } = stores;
  const { backAt, isAwayFor } = awayTimes(services, stores);
  const started = (requestId: string) => !!projects.assignment(requestId);

  // Since when each start or message meets only errors. A restart gives it the whole time
  // again.
  const failing = new Map<string, number>();
  const clock = createOwnerTime();
  const mayPass = createMayPass(services);

  // The latest text of a record, because an answer can come during each check.
  const changeCheck = (id: string, check: DesignCheck) =>
    designs.change(id, {
      checks: designs
        .get(id)!
        .checks!.map((c) => (c.id === check.id ? { ...c, ...check } : c)),
    });

  const changeReturn = (id: string, back: DesignReturn) =>
    designs.change(id, {
      returns: designs
        .get(id)!
        .returns!.map((r) => (r.id === back.id ? back : r)),
    });

  // The work of a design in the shape that a start needs, also before it has a workflow.
  function runOf({ build, createdAt, hold, projectId, taskId, title }: Design) {
    const run: Run = {
      ...{ id: build.requestId, projectId, taskId, title, createdAt },
      next: build.workflow ?? {},
      ...workflows.run(build.requestId),
      state: { kind: "waiting", step: "code", ...hold },
    };
    return run;
  }

  // What a start or a message became.
  function heard(id: string, next: Next): Found {
    if (next.kind === "stopped") return { you: next.reason };
    if (next.kind !== "waiting") return {};
    const { note, project, queue, you } = next;
    if (you && note) return { you: note };
    if (!note || queue || project) {
      failing.delete(id);
      return {
        hold: note || queue ? { note, queue } : undefined,
        yours: project === "missing",
      };
    }
    const since = failing.get(id) ?? Date.now();
    failing.set(id, since);
    return Date.now() - since > triesFor ? { you: note } : { hold: { note } };
  }

  // The words of somebody about a design, to the agent that has its conversation already.
  async function tell(
    { build, projectId, taskId, title, ...design }: Design,
    requestId: string,
    agentId: string | undefined,
    { orchestrator, provider }: Assignment,
    launcher: Launcher,
    text: string,
    catalog: Catalog,
  ): Promise<Found> {
    const agent = catalog.agents.find((a) => a.id === agentId);
    const next = await start(
      runOf({ build, projectId, taskId, title, ...design }),
      {
        ...{ step: "code", requestId, orchestrator, launcher },
        // Without one, the start says that the agent is gone.
        agentId: agentId ?? "",
        hold: (note) => ({ kind: "waiting", step: "code", note }),
        off: () => undefined,
        live: () => designs.get(design.id)?.end?.kind !== "stopped",
        wasStarted: () => started(requestId),
        begin: (gate) =>
          launchFor(
            catalog,
            {
              ...{ requestId, projectId, taskId, profile: "block-fixer" },
              ...{ orchestrator, provider, existingAgentId: agentId },
              ...{ includeRelated: false, instructions: "" },
              // The whole message has no place in a record.
              prompt: "A message about a design.",
            },
            {
              ...{ gate, workflow: build.requestId },
              blocked: { title, updatedAt: agent?.updatedAt },
              fill: () => text,
            },
          ),
      },
      catalog,
      Date.now(),
    );
    const found = heard(requestId, next);
    // It gets no message while it waits for the owner in its tool.
    return found !== "again" && "hold" in found && agent?.status === "waiting"
      ? { ...found, yours: true }
      : found;
  }

  const tellDesigner = (
    { design, launch, catalog }: Seen,
    requestId: string,
    text: string,
  ) => {
    const { account, agentId, orchestrator, provider } = launch;
    return tell(
      ...([design, requestId, agentId, launch] as const),
      {
        ...{ orchestrator, provider: provider! },
        account: (agentId && projects.agentAccount(agentId)) || account,
      },
      ...([text, catalog] as const),
    );
  };

  // Whether the Chief of Staff still decides. The owner can change it at any time.
  const isLead = (id: string, sourceId: string) =>
    leadsDesign(stores, designs.get(id), sourceId);

  const setLater = (id: string, later?: Design["later"]) => {
    if (!isDeepStrictEqual(designs.get(id)?.later, later))
      designs.change(id, { later });
  };

  // The time in which only the owner approves. Undefined when the Chief of Staff can go on.
  async function ownerFirst(
    { design, heard, project }: Seen,
    version: string,
  ): Promise<Found | undefined> {
    const { checks, id, later: known, taskId } = design;
    if (approverIn(stores, project.sourceId).by !== "later")
      return void setLater(id);
    const last = checks?.at(-1);
    // It read this version already, and left it to the owner.
    const isAsked =
      last?.version === version && (last.asked || last.answer?.kind === "ask");
    if (known?.passed || isAsked) return;
    if (heard?.shown.state.kind === "working") {
      setLater(id);
      return {};
    }
    const same = known?.version === version ? known : undefined;
    const { later, over } = clock.look(id, same, Date.now());
    const may = same && !over ? "yes" : await mayPass(taskId);
    if (may !== "yes") {
      // The next check asks again who wrote it, and the time that the owner knows stays.
      setLater(
        id,
        may === "unread" && same ? { ...later, version } : undefined,
      );
      return {};
    }
    setLater(id, { ...later, version, ...(over && { passed: now() }) });
    return over ? "again" : {};
  }

  // The owner can have written to the designer since, and that was an answer.
  const wroteSince = (agentId: string | undefined, at: string) =>
    !!agentId &&
    projects
      .messagesTo(agentId)
      .some((a) => Date.parse(a.createdAt) >= Date.parse(at));

  // The same for a question of the Chief of Staff about a design. After it, its advice goes to
  // the designer.
  async function adviseLate({
    design: { id, taskId },
    launch,
  }: Seen): Promise<Found | undefined> {
    const check = designs.get(id)?.checks?.at(-1);
    if (!check?.answer || check.later?.passed) return;
    const set = (later?: Later) => {
      if (!isDeepStrictEqual(check.later, later))
        changeCheck(id, { ...check, later });
    };
    if (
      !designAdvice(check) ||
      wentLate(runOf(designs.get(id)!), designs, started) ||
      wroteSince(launch.agentId, check.answer.at)
    )
      return void set();
    const { later, over } = clock.look(check.id, check.later, Date.now());
    const may = check.later && !over ? "yes" : await mayPass(taskId);
    if (may !== "yes")
      return void set(may === "unread" && check.later ? later : undefined);
    set({ ...later, ...(over && { passed: now() }) });
    return over ? "again" : undefined;
  }

  // Only for an older release, which does not know that the owner merges this task.
  function mergedByYou({ build, id }: Design) {
    const { workflow } = build;
    if (
      workflow?.final &&
      !workflow.final.byYou &&
      wentLate(runOf(designs.get(id)!), designs, started)
    )
      designs.change(id, {
        build: {
          ...build,
          workflow: { ...workflow, final: { ...workflow.final, byYou: true } },
        },
      });
  }

  // Gives a text to the Chief of Staff, in the conversation of the task.
  async function ask(
    { catalog, design, project }: Seen,
    version: string,
  ): Promise<Found> {
    const known = design.checks!;
    const last = known.at(-1);
    // One that never started can be about an older text.
    const kept = last && !last.answer && !last.asked && !started(last.id);
    const passed = designs.get(design.id)?.later?.passed;
    const check: DesignCheck = {
      id: kept ? last.id : randomUUID(),
      ...{ version, at: now() },
      ...(passed && { unanswered: passed }),
    };
    designs.change(design.id, {
      checks: [...(kept ? known.slice(0, -1) : known), check],
    });
    const run = runOf(design);
    const live = () => {
      const at = designs.get(design.id);
      return at?.checks?.at(-1)?.id === check.id && !decisionOn(at, projects);
    };
    const off = () =>
      isLead(design.id, project.sourceId)
        ? undefined
        : "You approve this design.";
    const to = await talking.ready(
      ...([run, "code", off, catalog, Date.now(), live] as const),
    );
    if ("next" in to) return heard(check.id, to.next);
    const bot = chiefFor(stores, run)!;
    const request: LaunchRequest = {
      ...{ requestId: check.id, projectId: run.projectId, taskId: run.taskId },
      ...{ profile: "design-checker", ...bot.settings, ...toTalk(to) },
      bot: { id: bot.id, instructions: bot.instructions },
      ...{ includeRelated: false, instructions: "" },
    };
    const prompt = launchPrompt(request, {
      ...{ agents: [], errors: {}, prs: [] },
      tasks: services.writtenTasks(run.taskId),
      projects: [project],
    });
    const next = await start(
      run,
      {
        ...{ step: "code", requestId: check.id, off, live },
        ...{ orchestrator: request.orchestrator, agentId: to.agentId },
        ...{ talk: true, launcher: heardBy(to, projects) },
        hold: (note) => ({ kind: "waiting", step: "code", note }),
        wasStarted: () => started(check.id),
        begin: (gate) =>
          launchFor(
            catalog,
            { ...request, prompt },
            {
              ...{ gate, workflow: run.id, blocked: { title: run.title } },
              // Each start has a new key, and only its hash is kept.
              fill(prompt) {
                const key = newKey();
                checks.saveKey(check.id, hashOf(key));
                return talking.message(
                  ...([run.id, check.id, "design"] as const),
                  fillApproval(prompt, address(), key),
                );
              },
            },
          ),
      },
      catalog,
      Date.now(),
    );
    return heard(check.id, next);
  }

  // The Chief of Staff has a text. Its answer comes through `design-checks.ts`.
  async function read(
    { catalog, design, project }: Seen,
    check: DesignCheck,
    version: string,
  ): Promise<Found> {
    const launch = projects.assignment(check.id);
    const turn = await turnOf(launch, catalog);
    // It can have answered while its tool did.
    if (designs.get(design.id)?.checks?.at(-1)?.answer) return "again";
    if (isAtWork(turn)) {
      const { since, waitsForYou } = workOf(launch ? [launch] : []);
      const times = [
        ...[since, timeOf(check.at), resumedAt(project)],
        backAt(launch?.computer),
      ];
      if (!waitsForYou && whyOverdue("agent", Date.now(), ...times))
        return {
          you: `The Chief of Staff gave no answer after ${agentHours} hours.`,
        };
      return {
        hold: "note" in turn ? { note: turn.note } : undefined,
        yours: waitsForYou,
      };
    }
    const talk = stores.talks.last(design.build.requestId);
    // Another conversation gets it, once.
    const unread =
      !!launch?.existingAgentId &&
      !!talk &&
      Date.parse(talk.at) < Date.parse(check.at) &&
      talking.isUnread(launch, turn, catalog);
    if (unread || check.version !== version) {
      const { checks = [] } = designs.get(design.id)!;
      designs.change(design.id, {
        checks: [
          ...checks.slice(0, -1),
          { id: randomUUID(), version, at: now() },
        ],
      });
      return "again";
    }
    return {
      you:
        "The Chief of Staff gave no answer. " +
        (turn.kind === "lost"
          ? turn.reason
          : turn.kind === "unsure"
            ? turn.note
            : "Its agent ended without one."),
    };
  }

  // The owner decides about this text from now on, whatever the answer was.
  function askOwner({ design }: Seen, version: string, reason: string) {
    const { checks = [] } = designs.get(design.id)!;
    const last = checks.at(-1);
    const own = last?.version === version;
    const check = own ? last : { id: randomUUID(), version, at: now() };
    designs.change(design.id, {
      checks: [
        ...(own ? checks.slice(0, -1) : checks),
        { ...check, asked: reason, askedAt: now() },
      ],
      hold: undefined,
    });
  }

  // A text that waits for an approval.
  async function decide(seen: Seen, version: string): Promise<Found> {
    const { catalog, design, project } = seen;
    mergedByYou(design);
    const first = await ownerFirst(seen, version);
    if (first) return first;
    const last = design.checks?.at(-1);
    const lead = approverIn(stores, project.sourceId).by !== "you";
    // The file can change while the Chief of Staff reads it, and its turn still goes on.
    if (lead && last && !last.answer && !last.asked && started(last.id))
      return read(seen, last, version);
    const next = nextOf(design, version, { lead, started });
    switch (next.kind) {
      case "you": {
        const late = lead ? await adviseLate(seen) : undefined;
        if (late) return late;
        return next.reason && !last?.asked ? { you: next.reason } : {};
      }
      case "reading":
        return read(seen, next.check, version);
      case "ask": {
        const blocked = await designEngine.whyBlocked(seen);
        const opinion = design.opinions?.at(-1);
        if (!blocked) return ask(seen, version);
        return blocked.passes
          ? {
              hold: { note: blocked.reason },
              yours: opinion && projects.assignment(opinion.id)?.waitsForYou,
            }
          : { you: blocked.reason };
      }
      case "send": {
        const { answer, id, sent = randomUUID() } = next.check;
        // Before the message, so that a crash cannot send another one.
        changeCheck(design.id, { ...next.check, id, sent });
        const advice = designAdvice(next.check);
        return tellDesigner(
          seen,
          sent,
          changeMessage(
            design.path,
            advice ? "late" : "lead",
            advice ?? answer!.message!,
          ),
        );
      }
      case "start": {
        const { build } = design;
        const approve = (gate?: () => string | undefined) =>
          designEngine.approve(design.id, version, { gate });
        // The builder has its own work already, and only gets the new version.
        if (started(build.requestId)) {
          const { body, status } = await approve();
          if (status === 200) return "again";
          const { error = "The approval was refused." } = body as {
            error?: string;
          };
          return heard(
            build.requestId,
            status === 502
              ? { kind: "waiting", step: "code", note: error }
              : { kind: "stopped", step: "code", reason: error },
          );
        }
        const result = await start(
          runOf(design),
          {
            ...{ step: "code", requestId: build.requestId, launcher: build },
            ...{ orchestrator: build.orchestrator, placed: true },
            hold: (note) => ({ kind: "waiting", step: "code", note }),
            off: () =>
              isLead(design.id, project.sourceId)
                ? undefined
                : "You approve this design.",
            live: () => designs.get(design.id)?.end?.kind !== "stopped",
            wasStarted: () => started(build.requestId),
            begin: (gate) =>
              approve(gate) as Promise<{ status: number; body: object }>,
          },
          catalog,
          Date.now(),
        );
        return heard(build.requestId, result);
      }
    }
  }

  // The design that its builder brought back.
  async function bring(seen: Seen, back: DesignReturn): Promise<Found> {
    const { catalog, design, now: file, state } = seen;
    if (!started(back.id))
      return tellDesigner(
        seen,
        back.id,
        returnMessage(design.path, back.reason),
      );
    if (
      design.end?.kind === "approved" &&
      design.end.version !== back.version
    ) {
      // Somebody changed the file since, so its new text needs its own approval.
      if (file?.version !== design.end.version) {
        changeReturn(design.id, { ...back, version: design.end.version });
        return "again";
      }
      const { go = randomUUID() } = back;
      changeReturn(design.id, { ...back, go });
      const builder = projects.assignment(design.build.requestId)!;
      return tell(
        ...([design, go, builder.agentId] as const),
        // As for its other messages, its own account counts.
        ...([builder, undefined, goOnMessage(design.path), catalog] as const),
      );
    }
    if (seen.unseen) return unseen;
    // Its designer asked the owner something, and goes on after the answer.
    if (state.kind === "missing" && state.asks) return {};
    if (state.kind === "missing") return { you: state.reason };
    if (state.kind !== "review") return {};
    if (state.version === back.version)
      return {
        you: state.failed
          ? "The run of its designer failed."
          : "Its designer ended without a change of the design.",
      };
    return state.failed ? {} : decide(seen, state.version);
  }

  // What holds it back, and since when.
  const heldBy = (id: string, { hold, yours }: Held) =>
    hold &&
    heldSince(
      ...([designs.get(id)?.hold, hold, Date.now()] as const),
      // No limit counts while its computer does not answer.
      yours || isAwayFor(id),
    );

  // The owner decides once something holds it back for too long. What Ducky cannot check
  // says so in the state of the design.
  function limited(id: string, found: Found): Found {
    if (found === "again" || "you" in found) return found;
    const hold = heldBy(id, found);
    const why = hold && !hold.unseen && whyHeldTooLong(hold, Date.now());
    return why ? { you: why } : found;
  }

  // One step of one design. The owner decides about a text, or answers the builder.
  async function follow(id: string, catalog: Catalog): Promise<Found> {
    // A project that does not answer now says nothing.
    const seen = await designEngine.find(id, catalog).catch(() => undefined);
    if (!seen) return unseen;
    const { design, state } = seen;
    if (design.end?.kind === "stopped") return {};
    if (started(design.build.requestId)) {
      const back = openReturn(design.returns, started);
      if (!back) {
        if (await isSettled(design, catalog)) {
          changeReturn(id, { ...design.returns!.at(-1)!, settled: true });
          return "again";
        }
        const found = await nextReturn(design, catalog, turnOf);
        if (!found || design.end?.kind !== "approved") return {};
        designs.change(id, {
          returns: [
            ...(design.returns ?? []),
            {
              ...{ id: randomUUID(), at: now(), version: design.end.version },
              ...found,
            },
          ],
        });
        return found.failed ? {} : "again";
      }
      const found = limited(id, await bring(seen, back));
      if (found === "again" || !("you" in found)) return found;
      // Only the approval of a new version is a decision. Everything else needs the owner at
      // the builder.
      if (state.kind === "review" && state.version !== back.version)
        askOwner(seen, state.version, found.you);
      else changeReturn(id, { ...back, failed: found.you });
      return {};
    }
    if (seen.unseen) return unseen;
    if (state.kind === "review" && state.failed && !design.later?.passed)
      setLater(id);
    if (state.kind !== "review" || state.failed) return {};
    const found = limited(id, await decide(seen, state.version));
    if (found === "again" || !("you" in found)) return found;
    askOwner(seen, state.version, found.you);
    return {};
  }

  // Whether something can still follow. A crash can come between a decision and the start
  // of the builder, and then nobody decided.
  async function isOpen(design: Design) {
    const { build, id, returns } = design;
    const end = decisionOn(design, projects);
    if (end && end.kind !== "approved") return false;
    if (!started(build.requestId) || openReturn(returns, started)) return true;
    // Without this, each design of the past makes Ducky list every agent again.
    if (!canReturn(design)) return false;
    const place = projects.assignment(id)?.workspaceId;
    return !place || !(await isGone(services.disk, place).catch(() => false));
  }

  // More steps can follow at once, such as the message after an approval.
  const mostSteps = 4;

  async function advance(id: string, catalog: Catalog) {
    for (let step = 0; step < mostSteps; step++) {
      const found = await follow(id, catalog);
      if (found === "again") continue;
      const hold = "you" in found ? undefined : heldBy(id, found);
      if (!isDeepStrictEqual(designs.get(id)?.hold, hold))
        designs.change(id, { hold });
      return;
    }
  }

  const known = () => {
    const linked = projects.list();
    return designs
      .latest()
      .filter(
        ({ checks, id, projectId }) =>
          checks &&
          linked.some((p) => p.id === projectId) &&
          projects.assignment(id),
      );
  };

  // When the list was asked for that the last check of each design used.
  const used = new Map<string, number>();
  // Its conversation and its builder belong to the workflow.
  const locked = <T>({ build, taskId }: Design, work: () => Promise<T>) =>
    alone("design " + taskId, () => alone("workflow " + build.requestId, work));

  async function checkOne(id: string, catalog: Catalog) {
    const design = designs.get(id);
    if (!design || (used.get(id) ?? 0) > catalog.at) return;
    used.set(id, catalog.at);
    // Its time does not count as one in which a start fails.
    const paused = pausedReason(
      projects.list().find((p) => p.id === design.projectId)!,
      "code",
      "tasks",
    );
    if (!paused) return advance(id, catalog);
    if (!decisionOn(design, projects))
      designs.change(id, { hold: { note: paused } });
  }

  return {
    // Each design that Ducky can continue without a click. One from before the Chief of
    // Staff could approve has no `checks`.
    async tick(listed: Directory) {
      const all = known();
      const open = await Promise.all(all.map(isOpen));
      const list = all.filter((_, i) => open[i]);
      if (!list.length) return;
      const catalog = await listed();
      await linkedAgents(catalog);
      await Promise.all(
        list.map((design) =>
          locked(design, () => checkOne(design.id, catalog)).catch(() => {}),
        ),
      );
    },
    // Only this design, for a signal.
    async check(id: string, listedFor: ListedFor) {
      const design = known().find((d) => d.id === id);
      if (!design) return;
      return locked(design, async () => {
        if (!(await isOpen(design))) return;
        const catalog = await listedFor(design.projectId);
        await linkedAgents(catalog);
        await checkOne(id, catalog);
        return catalog;
      });
    },
  };
}
