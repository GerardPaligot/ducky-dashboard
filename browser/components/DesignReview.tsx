import { orchestratorNames } from "../../shared/schema/tools.ts";
import { toolOf } from "../../services/index.ts";
import { useMutation, useQuery } from "@tanstack/react-query";
import {
  ArrowUpRight,
  Copy,
  FastForward,
  MessagesSquare,
  Rocket,
  Square,
} from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import {
  challengerJob,
  countWords,
  designLabel,
  isOpen,
  wordLimit,
} from "../../shared/designs.ts";
import {
  designDetail,
  type DesignDetail,
  type DesignRequest,
  type DesignState,
  type ShownDesign,
} from "../../shared/schema/designs.ts";
import { holding, isHeld } from "../lib/client.ts";
import { demoMode, read, remote, send } from "../lib/connection.ts";
import { useCopy } from "../lib/copy.ts";
import { useDucky } from "../lib/ducky.ts";
import { useGone } from "../lib/gone.ts";
import { launchedOf, launchNotice } from "../lib/launch.ts";
import {
  age,
  designEntry,
  projectFor,
  projectProblem,
  offIn,
} from "../lib/work.ts";
import { AgentLink } from "./AgentLink.tsx";
import { AskForChanges } from "./AskForChanges.tsx";
import { BotTag } from "./BotTag.tsx";
import { DesignHistory } from "./DesignHistory.tsx";
import { StepsToCode } from "./DesignSteps.tsx";
import { DesignText, Folded } from "./DesignText.tsx";
import { Opinion } from "./Opinion.tsx";
import { Reason, Status } from "./ui.tsx";

type Change = Exclude<DesignRequest, { type: "start" | "challenge" }>;

const canApprove = (state: DesignState) =>
  state.kind === "review" || (state.kind === "approved" && !!state.changed);

// A version of the file on screen.
type Shown = {
  text: string;
  version: string;
  // When Ducky read it.
  at: number;
  // The owner could approve it then.
  offered: boolean;
};

const shownOf = (
  { now, design }: DesignDetail,
  at: number,
): Shown | undefined =>
  now && { ...now, at, offered: canApprove(design.state) };

// The times of one refresh differ by some milliseconds from one answer to the next.
const sameRefresh = 1000;

// When Ducky last read everything. It changes once for each refresh.
function useRefreshed() {
  const { readAt } = useDucky();
  const [refreshed, set] = useState(readAt);
  if (Math.abs(readAt - refreshed) <= sameRefresh) return refreshed;
  set(readAt);
  return readAt;
}

// The file as Ducky reads it now, and the version of it that stays on screen.
function useFile(design: ShownDesign) {
  const refreshed = useRefreshed();
  // The overview says when anything else changes.
  const changes = isOpen(design) || canApprove(design.state);
  const moment = JSON.stringify([
    design.state,
    design.opinion,
    changes && refreshed,
  ]);
  const file = useQuery<DesignDetail>({
    queryKey: ["design", design.id],
    retry: false,
    // Keep nothing once the panel is closed.
    gcTime: 0,
    queryFn: ({ signal }) =>
      read("/api/designs/" + design.id, designDetail, {
        signal,
        failure: "Cannot read the design.",
      }),
  });
  const { data, dataUpdatedAt, refetch } = file;
  // When the owner last came back, perhaps from an edit of the file.
  const [back, setBack] = useState(0);
  useEffect(() => {
    const returned = () => {
      setBack(Date.now());
      void refetch();
    };
    window.addEventListener("focus", returned);
    return () => window.removeEventListener("focus", returned);
  }, [refetch]);
  useEffect(() => void refetch({ cancelRefetch: false }), [moment, refetch]);
  const { opinion, state } = data?.design ?? design;
  const [shown, show] = useState<Shown>();
  const latest = data && shownOf(data, dataUpdatedAt);
  // A click approves what is on screen, so a new text never takes its place just before.
  const newer =
    !!shown?.offered &&
    !!latest?.offered &&
    shown.version !== latest.version &&
    shown.at >= back;
  if (!newer && shown?.at !== latest?.at) show(latest);
  return {
    ...{ file, opinion, state, shown, newer },
    showLatest: () => show(latest),
    // Reads the file again, and shows it whatever is on screen.
    async readAgain() {
      const { data, dataUpdatedAt } = await refetch();
      if (data) show(shownOf(data, dataUpdatedAt));
    },
  };
}

// Sends what the owner decided. `read` then reads the design again.
function useChange(
  { builder, designer, tool }: Record<"builder" | "designer" | "tool", string>,
  read: () => Promise<void>,
) {
  const { notify, refresh, report } = useDucky();
  const gone = useGone();
  const { mutate, error, isPending, variables } = useMutation({
    mutationKey: holding("design"),
    retry: false,
    mutationFn: (request: Change) =>
      send("/api/designs", request, "The design was not changed."),
    async onSuccess(answer, request) {
      const launched = launchedOf(answer);
      report(
        launched
          ? launchNotice(
              launched,
              request.type === "send" || request.type === "change"
                ? "Sent to " + designer
                : builder + " started",
            )
          : {
              approve: "Version approved",
              skip: builder + " started",
              stop: "Design stopped",
              open: "Opened in " + tool,
              send: "Sent to " + designer,
              change: "Sent to " + designer,
            }[request.type],
      );
      // Until then, the same button would offer it again.
      await read();
    },
    async onError(error) {
      if (gone.current) notify(error.message, true);
      await read();
    },
    onSettled: () => void refresh(),
  });
  return {
    error,
    busy: isPending,
    // What was asked last.
    asked: variables,
    act(request: Change) {
      if (!isHeld("design")) mutate(request);
    },
  };
}

// The design of a task, and what the owner can do with it.
export function DesignReview({ design }: { design: ShownDesign }) {
  const { data, show } = useDucky();
  const { id, path, designer, builder } = design;
  const nameOf = (id?: string) => data.bots?.find((b) => b.id === id);
  const author = nameOf(designer.botId);
  const name = author?.name ?? "The designer";
  const next = nameOf(builder.botId)?.name ?? "the builder";
  const agent = data.agents.find((a) => a.id === designer.agentId);
  const { file, opinion, state, ...reading } = useFile(design);
  const { shown, newer, showLatest, readAgain } = reading;
  const { error, busy, asked, act } = useChange(
    {
      builder: nameOf(builder.botId)?.name ?? "Builder",
      designer: name,
      tool: orchestratorNames[designer.orchestrator],
    },
    readAgain,
  );
  const copyText = useCopy("Design copied");
  const copyPath = useCopy("Path copied");
  const { tone, label, detail } = designLabel(design);
  const { approved, blocked, notes = [] } = file.data ?? {};
  // Its builder said that it cannot work, so this is about a new version for the same agent.
  const back = data.assignments?.some((a) => a.requestId === builder.requestId)
    ? design.returns?.at(-1)
    : undefined;
  const coder = data.agents.find((a) =>
    data.assignments?.some(
      (x) => x.requestId === builder.requestId && x.agentId === a.id,
    ),
  );
  const look = design.checks?.at(-1);
  const advice =
    state.kind === "review" && look?.version === state.version
      ? look.answer?.recommend
      : undefined;
  const same = !!back && shown?.version === back.version;
  const place = file.data?.file;
  const open = isOpen({ state });
  const decided = state.kind === "approved";
  const words = shown && open ? countWords(shown.text) : 0;
  const text =
    decided && !state.changed
      ? approved?.text
      : (shown?.text ?? approved?.text);
  // Only the Mac has the file.
  const here = !remote && !!shown && !!place;
  const refused =
    error &&
    (asked?.type === "approve" && shown && shown.version !== asked.version
      ? "The file changed, so nothing was approved. This is the new version."
      : error.message);
  // Its teammate works where the builder would.
  const challenged = open && opinion?.state?.kind === "working";
  const project = projectFor(designEntry(design), data);
  const problem = projectProblem(project, data);
  const off = offIn(project?.id, data);
  // One whole opinion is enough for each version.
  const askable =
    state.kind === "review" &&
    !challenged &&
    !(
      opinion?.state?.kind === "ready" &&
      !opinion.state.failed &&
      opinion.version === (shown?.version ?? state.version)
    );
  // The last review that needed this design.
  const compared = data.assignments
    ?.filter((a) => a.approved?.design === id)
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))[0];
  const actions: ReactNode[] = [
    here && !demoMode && toolOf(designer.orchestrator).opensFiles && (
      <button
        key="file"
        className="secondary"
        disabled={busy}
        onClick={() => act({ type: "open", id })}
      >
        <ArrowUpRight />
        Open the file in {orchestratorNames[designer.orchestrator]}
      </button>
    ),
    agent && <AgentLink key="agent" agent={agent} name={name} />,
    here && !toolOf(designer.orchestrator).opensFiles && (
      <button key="path" className="secondary" onClick={() => copyPath(place)}>
        <Copy />
        Copy the path
      </button>
    ),
    text && (
      <button key="text" className="secondary" onClick={() => copyText(text)}>
        <Copy />
        Copy the text
      </button>
    ),
  ];
  return (
    <div className="design-review">
      <Status tone={tone}>
        {label}
        {"at" in state && " · " + age(state.at)}
      </Status>
      {detail && <p className={tone}>{detail}</p>}
      {design.stuck && (
        <p>
          Nobody changes this design any more. Answer {next} yourself.{" "}
          {coder && <AgentLink agent={coder} name={next} />}
        </p>
      )}
      {!data.workflows?.runs.some((r) => r.id === builder.requestId) && (
        <StepsToCode design={design} />
      )}
      <p className="written">
        {(decided || state.kind === "review") && <span>Written by</span>}
        {author ? <BotTag bot={author} /> : name}
        <code>{path}</code>
      </p>
      {file.isPending ? (
        <p className="muted">Reading the design…</p>
      ) : (
        file.isError && (
          <p role="alert" className="failed">
            {file.error.message}{" "}
            <button
              className="inline-action"
              disabled={file.isFetching}
              onClick={() => file.refetch()}
            >
              Try again
            </button>
          </p>
        )
      )}
      {approved && (
        <Folded
          title={
            approved.earlier
              ? "Read the design you approved before"
              : "Read the approved design"
          }
        >
          <DesignText>{approved.text}</DesignText>
        </Folded>
      )}
      {compared?.approved?.unread && (
        <p className="waiting">
          {nameOf(compared.botId)?.name ?? "The architecture reviewer"} could
          not read the approved design, so the design was not checked.
        </p>
      )}
      {(open || (decided && state.changed)) && shown && (
        <>
          {words > wordLimit && (
            <p className="waiting">
              {words} words in the first part. It should have {wordLimit} at
              most.
            </p>
          )}
          <DesignText>{shown.text}</DesignText>
        </>
      )}
      {state.kind === "stopped" && shown && (
        <Folded title="Read the design">
          <DesignText>{shown.text}</DesignText>
        </Folded>
      )}
      <div className="design-actions empty:hidden">{actions}</div>
      <div role="status">
        {newer && (
          <p className="waiting">
            The file changed.{" "}
            <button className="inline-action" onClick={showLatest}>
              Show the new version
            </button>
          </p>
        )}
      </div>
      {opinion && (
        <Opinion
          key={opinion.id}
          design={{ ...design, state }}
          opinion={opinion}
          read={file.data?.opinion}
          version={decided ? approved?.version : shown?.version}
          designer={name}
          busy={busy}
          send={act}
          refused={asked?.type === "send" ? error?.message : undefined}
        />
      )}
      {state.kind === "working" && (
        <p>
          {state.unread
            ? "You can approve the design once Ducky can check it again."
            : `You can approve the design once ${name} is done.`}
        </p>
      )}
      {open &&
        notes.map((note) => (
          <p key={note} className="waiting">
            {note}
          </p>
        ))}
      {state.kind !== "working" && !challenged && blocked && (
        <p role="alert" className="failed">
          {blocked}
        </p>
      )}
      {refused && asked?.type !== "send" && (
        <p role="alert" className="failed">
          {refused}
        </p>
      )}
      {askable && (
        <div className="decision">
          <span>
            A teammate can look for problems first. This is optional.
            <Reason projectId={project?.id}>
              {blocked ? undefined : problem}
            </Reason>
          </span>
          <button
            className="secondary"
            disabled={
              !shown || newer || !!blocked || busy || !project || !!problem
            }
            onClick={() =>
              shown &&
              show({
                kind: "launch",
                profile: challengerJob,
                challenge: { design, version: shown.version },
              })
            }
          >
            <MessagesSquare />
            Ask for a second opinion
          </button>
        </div>
      )}
      {/* The status already says what the owner decided. */}
      {(design.checks?.length || design.returns?.length) && (
        <DesignHistory design={{ ...design, state }} />
      )}
      {state.kind === "review" && !challenged && (
        <AskForChanges
          key={look?.id}
          advice={advice?.do === "send" ? advice.message : undefined}
          busy={busy}
          designer={name}
          disabled={!shown || newer}
          send={(requestId, text) =>
            shown &&
            act({
              ...{ type: "change", id, requestId, text },
              version: shown.version,
            })
          }
        />
      )}
      {state.kind === "review" && !challenged && (
        <div className="decision">
          <span>
            {advice?.do === "approve" && "The Chief of Staff suggests this. "}
            {design.decides === "lead" &&
              "You need not wait for the Chief of Staff. "}
            {same
              ? `${next} says that this version cannot work.`
              : `${next} gets exactly this version.`}
            {!back && <Reason projectId={project?.id}>{off}</Reason>}
          </span>
          <button
            className="primary"
            disabled={
              !shown || newer || !!blocked || same || busy || (!back && !!off)
            }
            onClick={() =>
              shown && act({ type: "approve", id, version: shown.version })
            }
          >
            <Rocket />
            {back ? `Approve for ${next}` : `Approve and start ${next}`}
          </button>
        </div>
      )}
      {state.kind === "missing" && !challenged && !back && (
        <div className="decision">
          <span>
            {next} can also work from the task.
            <Reason projectId={project?.id}>{off}</Reason>
          </span>
          <button
            className="secondary"
            disabled={!file.data || !!blocked || busy || !!off}
            onClick={() => act({ type: "skip", id })}
          >
            <FastForward />
            Start {next} without a design
          </button>
        </div>
      )}
      {decided && state.changed && (
        <div className="decision">
          <span>{next} is not told about it.</span>
          <button
            className="secondary"
            disabled={!shown || newer || !!blocked || busy}
            onClick={() =>
              shown && act({ type: "approve", id, version: shown.version })
            }
          >
            Approve this version
          </button>
        </div>
      )}
      {open && (
        <div className="decision">
          <span>
            {state.kind === "review" &&
              !challenged &&
              "You can also edit the file. "}
            {back
              ? `If you stop, you answer ${next} yourself.`
              : `If you stop, ${next} does not start.`}
          </span>
          <button
            className="secondary"
            disabled={busy}
            onClick={() => act({ type: "stop", id })}
          >
            <Square />
            Stop here
          </button>
        </div>
      )}
    </div>
  );
}
