import {
  countWords,
  designItem,
  isOpen,
  needsReview,
  opinionMessage,
} from "../../../shared/designs.ts";
import { openBlock } from "../../../shared/blocked.ts";
import { sameBot } from "../../../shared/bots.ts";
import { type Agent } from "../../../shared/schema/agents.ts";
import {
  type DesignDetail,
  type DesignRequest,
  type DesignState,
  type ShownDesign,
} from "../../../shared/schema/designs.ts";
import { type Activity } from "../../../shared/schema/activity.ts";
import { type Snapshot } from "../../../shared/schema/snapshot.ts";
import { type WorkflowRequest } from "../../../shared/schema/workflows.ts";
import { settledSteps } from "../../../shared/workflows.ts";
import { withAnswers } from "../../lib/work.ts";
import { ago } from "../data/basics.ts";
import {
  opinionPathOf,
  pathOf,
  records,
  versionOf,
  type Record,
} from "../data/designs.ts";
import { work } from "../data/folders.ts";
import { Refusal, type Call, type Route } from "../route.ts";
import { change, read } from "../state.ts";
import { startAgent } from "./launch.ts";

const written = (title: string) => `Start small, and keep what is there today.

## Problem Statement
${title} takes too many steps. It must take one.

## Recommended Approach
One new button on the page of a recipe. No API changes.

## To decide
Where does the button go? Recommended: next to **Save**.
`;

const thoughts = `1. **The button is easy to miss on a phone.** The page of a recipe is long, so a reader at the
   bottom does not see it. Keep the button on screen while the page scrolls.

I checked the page of a recipe on a phone. I found no other serious problem.
`;

const launchOf = (id: string, { assignments }: Snapshot) =>
  assignments!.find((a) => a.requestId === id)!;

const designerOf = ({ design }: Record, data: Snapshot) =>
  data.agents.find((a) => a.id === launchOf(design.id, data).agentId);

const teammateOf = ({ design }: Record, data: Snapshot) => {
  const last = design.opinions?.at(-1);
  return (
    last && data.agents.find((a) => a.id === launchOf(last.id, data).agentId)
  );
};

const busy = (agent?: Agent) =>
  !agent || agent.status === "running" || agent.status === "waiting";

function stateOf(record: Record, data: Snapshot): DesignState {
  const { design, file } = record;
  const { end } = design;
  if (end?.kind === "approved")
    return {
      kind: "approved",
      at: end.at,
      changed: (!!file && versionOf(file) !== end.version) || undefined,
    };
  if (end) return end;
  const asked = openBlock(design)?.state;
  if (asked?.kind === "asks")
    return {
      ...{ kind: "missing", asks: true },
      reason: asked.question ?? asked.reason,
    };
  if (busy(designerOf(record, data))) return { kind: "working" };
  return file
    ? { kind: "review", version: versionOf(file), words: countWords(file) }
    : { kind: "missing", reason: "The designer ended without a file." };
}

function opinionOf(record: Record, data: Snapshot): ShownDesign["opinion"] {
  const last = record.design.opinions?.at(-1);
  if (!last) return;
  const { id, version, message } = last;
  const { agentId, botId, orchestrator } = launchOf(id, data);
  return {
    ...{ id, version, by: { agentId, botId, orchestrator } },
    state: busy(teammateOf(record, data))
      ? { kind: "working" }
      : record.opinion
        ? { kind: "ready" }
        : { kind: "missing", reason: "The teammate ended without an opinion." },
    sentAt: message && launchOf(message, data).createdAt,
  };
}

function shown(record: Record, data: Snapshot): ShownDesign {
  const { build, bots: _, end: __, opinions: ___, ...design } = record.design;
  const { agentId, botId, orchestrator } = launchOf(design.id, data);
  return {
    ...design,
    state: stateOf(record, data),
    designer: { agentId, botId, orchestrator },
    opinion: opinionOf(record, data),
    builder: { requestId: build.requestId, botId: build.bot?.id },
  };
}

export const shownDesigns = (data: Snapshot) =>
  records.map((record) => shown(record, data));

function find(id: string) {
  const record = records.find((r) => r.design.id === id);
  if (!record) throw new Refusal(404, "This design is no longer available.");
  return record;
}

const challenging = "A teammate gives a second opinion. Wait until it ends.";

const drawing = "The designer is working. Wait until it ends.";

function detail(record: Record): DesignDetail {
  const data = read();
  const { design, file, opinion } = record;
  const { end, opinions, path } = design;
  const seen = shown(record, data);
  const open = isOpen(seen);
  return {
    design: seen,
    now: file ? { text: file, version: versionOf(file) } : undefined,
    approved:
      end?.kind === "approved"
        ? { text: end.text, version: end.version, at: end.at }
        : undefined,
    opinion:
      opinion && seen.opinion?.state?.kind === "ready"
        ? {
            ...{ text: opinion, version: versionOf(opinion) },
            message: opinionMessage(path, opinions!.at(-1)!.path),
            unsendable: seen.state.kind === "working" ? drawing : undefined,
          }
        : undefined,
    file: `${work}/recipes-worktrees/${path.slice("specs/".length, -".md".length)}/${path}`,
    blocked:
      seen.state.kind === "working"
        ? drawing
        : seen.opinion?.state?.kind === "working"
          ? challenging
          : undefined,
    notes: !open
      ? []
      : design.bots.flatMap((saved) => {
          const now = data.bots?.find((b) => b.id === saved.id);
          if (now && !now.deleted && sameBot(now, saved)) return [];
          return `${saved.name} ${!now || now.deleted ? "was deleted" : "changed"} since you started the design. The start keeps what you chose then.`;
        }),
  };
}

// An agent ends, and then its file is there, unless the owner stopped it.
const finish = (id: string, write: () => Activity[]) =>
  change((data) => {
    const agent = data.agents.find((a) => a.id === id);
    if (agent?.status !== "running") return data;
    const news = write();
    return {
      ...data,
      agents: data.agents.map((a) =>
        a.id === id
          ? {
              ...a,
              status: "done",
              stage: "Done",
              unread: true,
              updatedAt: ago(0),
            }
          : a,
      ),
      activity: [...news, ...(data.activity ?? [])],
    };
  });

// The designer writes for a while.
function draw(record: Record, text: string) {
  const { id, title } = record.design;
  setTimeout(finish, 4000, designerOf(record, read())!.id, () => {
    record.file = text;
    return [
      {
        ...{ id: Date.now(), at: ago(0), kind: "design-ready", title },
        item: designItem(id),
      },
    ];
  });
}

// The blocked designer that has this work, and gets the answer of the owner.
export const askedDesign = (
  request: Extract<WorkflowRequest, { type: "answer" }>,
) =>
  records.find(({ design }) => {
    const open = openBlock(design);
    return (
      design.build.requestId === request.id &&
      !design.end &&
      open?.state.kind === "asks" &&
      open.block.id === request.block
    );
  });

export function answerDesigner(record: Record, answers: string[]) {
  const { design } = record;
  design.blocks = withAnswers(design.blocks!, answers).map((b) => ({
    ...b,
    events: b.events.map((e) =>
      e.kind === "sent" ? { ...e, unsent: undefined } : e,
    ),
  }));
  change((data) => ({
    ...data,
    agents: data.agents.map((a) =>
      a.id === launchOf(design.id, data).agentId
        ? {
            ...{ ...a, status: "running", asksInTask: undefined },
            ...{ stage: "Writing the design", updatedAt: ago(0) },
          }
        : a,
    ),
  }));
  draw(record, written(design.title));
}

function begin({ request, build }: Extract<DesignRequest, { type: "start" }>) {
  const known = records.find((r) => r.design.id === request.requestId);
  if (known) return;
  if (request.orchestrator !== build.orchestrator)
    throw new Refusal(
      409,
      "The designer and the builder share a worktree, so they need the same tool. Choose one for both in Details.",
    );
  const { bots = [], tasks } = read();
  const { requestId: id, projectId, taskId } = request;
  const { title } = tasks.find((t) => t.id === taskId)!;
  const ids = [build, ...(build.workflow?.review ?? [])].map((r) => r.bot?.id);
  const record: Record = {
    design: {
      ...{ id, projectId, taskId: taskId!, title, build },
      path: pathOf(title),
      createdAt: ago(0),
      bots: bots.filter((b) => ids.includes(b.id)),
    },
  };
  // A task has one design at a time.
  const earlier = records.findIndex((r) => r.design.taskId === taskId);
  if (earlier >= 0) records.splice(earlier, 1);
  records.unshift(record);
  change((data) => startAgent(data, request));
  draw(record, written(title));
}

function challenge({
  id,
  request,
}: Extract<DesignRequest, { type: "challenge" }>) {
  const record = find(id);
  const { design } = record;
  const { requestId } = request;
  const answer = () => ({ assignment: launchOf(requestId, read()) });
  if (design.opinions?.some((o) => o.id === requestId)) return answer();
  const { opinion, state } = shown(record, read());
  if (opinion?.state?.kind === "working") throw new Refusal(409, challenging);
  if (
    request.design?.kind !== "challenge" ||
    state.kind !== "review" ||
    state.version !== request.design.version
  )
    throw new Refusal(
      409,
      "The design changed since the page showed it. Read it again.",
    );
  record.opinion = undefined;
  design.opinions = [
    ...(design.opinions ?? []),
    {
      ...{ id: requestId, version: state.version },
      path: opinionPathOf(design.path),
    },
  ];
  const { workspaceId } = launchOf(id, read());
  change((data) => startAgent(data, { ...request, worktreeId: workspaceId }));
  setTimeout(finish, 4000, teammateOf(record, read())!.id, () => {
    record.opinion = thoughts;
    return [];
  });
  return answer();
}

function send({
  id,
  requestId,
  version,
  message,
}: Extract<DesignRequest, { type: "send" }>) {
  const record = find(id);
  const { design, opinion } = record;
  const last = design.opinions?.at(-1);
  if (last?.message !== requestId) {
    if (!last || last.message || !opinion || versionOf(opinion) !== version)
      throw new Refusal(409, "The opinion changed. Read it again.");
    last.message = requestId;
    const { agentId, orchestrator, profile, projectId, provider, taskId } =
      launchOf(id, read());
    change((data) =>
      startAgent(data, {
        ...{ requestId, projectId, taskId, orchestrator, profile, provider },
        ...{ existingAgentId: agentId, instructions: "", prompt: message },
      }),
    );
    draw(
      record,
      record.file +
        "\n## After the second opinion\nThe first point is right, and the design now follows it.\n",
    );
  }
  return { assignment: launchOf(requestId, read()) };
}

function decide({
  id,
  ...request
}: Extract<DesignRequest, { type: "approve" | "skip" }>) {
  const record = find(id);
  const { design, file } = record;
  const { build, end } = design;
  const state = stateOf(record, read());
  if (end && !(state.kind === "approved" && request.type === "approve"))
    throw new Refusal(
      409,
      end.kind === "stopped"
        ? "This design was stopped, so nothing can start from it. Start the task again."
        : "The builder already started from this design.",
    );
  const opinion = opinionOf(record, read());
  if (!end && !needsReview({ state, opinion }))
    throw new Refusal(409, state.kind === "working" ? drawing : challenging);
  if (request.type === "skip") design.end = { kind: "skipped", at: ago(0) };
  else {
    if (!file || versionOf(file) !== request.version)
      throw new Refusal(
        409,
        "The design changed since the page showed it. Nothing was started. Read the new version, then approve it.",
      );
    const { version } = request;
    design.end = { kind: "approved", text: file, version, at: ago(0) };
  }
  // The builder that started is not told.
  if (end) return change((data) => ({ ...data }));
  const { workspaceId } = launchOf(id, read());
  const { workflow } = build;
  change((data) =>
    startAgent(data, {
      ...build,
      worktreeId: workspaceId,
      workflow:
        workflow && settledSteps(workflow, design.end?.kind === "approved"),
    }),
  );
  return { assignment: read().assignments![0] };
}

export const designs: Route[] = [
  {
    method: "GET",
    path: "/api/designs/:id",
    answer: ({ params }) => detail(find(params.id)),
  },
  {
    method: "POST",
    path: "/api/designs",
    answer({ value }: Call<DesignRequest>) {
      switch (value.type) {
        case "start":
          begin(value);
          return { assignment: launchOf(value.request.requestId, read()) };
        case "challenge":
          return challenge(value);
        case "send":
          return send(value);
        case "stop": {
          const { design } = find(value.id);
          if (design.end && design.end.kind !== "stopped")
            throw new Refusal(
              409,
              "The builder already started from this design.",
            );
          design.end ??= { kind: "stopped", at: ago(0) };
          return change((data) => ({ ...data }));
        }
        case "open":
          throw new Refusal(409, "The demo has no file to open.");
        default:
          return decide(value);
      }
    },
  },
];
