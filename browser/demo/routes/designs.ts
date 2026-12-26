import {
  countWords,
  designItem,
  isOpen,
  needsReview,
} from "../../../shared/designs.ts";
import { sameBot } from "../../../shared/bots.ts";
import { type Agent } from "../../../shared/schema/agents.ts";
import {
  type DesignDetail,
  type DesignRequest,
  type DesignState,
  type ShownDesign,
} from "../../../shared/schema/designs.ts";
import { type Snapshot } from "../../../shared/schema/snapshot.ts";
import { ago } from "../data/basics.ts";
import { pathOf, records, versionOf, type Record } from "../data/designs.ts";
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

const launchOf = (id: string, { assignments }: Snapshot) =>
  assignments!.find((a) => a.requestId === id)!;

const designerOf = ({ design }: Record, data: Snapshot) =>
  data.agents.find((a) => a.id === launchOf(design.id, data).agentId);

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
  if (busy(designerOf(record, data))) return { kind: "working" };
  return file
    ? { kind: "review", version: versionOf(file), words: countWords(file) }
    : { kind: "missing", reason: "The designer ended without a file." };
}

function shown(record: Record, data: Snapshot): ShownDesign {
  const { build, bots: _, end: __, ...design } = record.design;
  const { agentId, botId, orchestrator } = launchOf(design.id, data);
  return {
    ...design,
    state: stateOf(record, data),
    designer: { agentId, botId, orchestrator },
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

function detail(record: Record): DesignDetail {
  const data = read();
  const { design, file } = record;
  const { end, path } = design;
  const seen = shown(record, data);
  const open = isOpen(seen);
  return {
    design: seen,
    now: file ? { text: file, version: versionOf(file) } : undefined,
    approved:
      end?.kind === "approved"
        ? { text: end.text, version: end.version, at: end.at }
        : undefined,
    file: `${work}/recipes-worktrees/${path.slice("specs/".length, -".md".length)}/${path}`,
    blocked:
      seen.state.kind === "working"
        ? "The designer is working. Wait until it ends."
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

// The designer ends, with a file unless the owner stopped it.
const finish = (record: Record) =>
  change((data) => {
    const agent = designerOf(record, data);
    if (agent?.status !== "running") return data;
    const { id, title } = record.design;
    record.file = written(title);
    return {
      ...data,
      agents: data.agents.map((a) =>
        a.id === agent.id
          ? {
              ...a,
              status: "done",
              stage: "Done",
              unread: true,
              updatedAt: ago(0),
            }
          : a,
      ),
      activity: [
        {
          id: Date.now(),
          at: ago(0),
          kind: "design-ready",
          item: designItem(id),
          title,
        },
        ...(data.activity ?? []),
      ],
    };
  });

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
  setTimeout(finish, 4000, record);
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
  if (!end && !needsReview({ state }))
    throw new Refusal(409, "The designer is working. Wait until it ends.");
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
  change((data) => startAgent(data, { ...build, worktreeId: workspaceId }));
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
