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
import { onDesign, useClick, useFailed, useOff } from "../lib/clicking.ts";
import { demoMode, read, remote, send } from "../lib/connection.ts";
import { useCopy } from "../lib/copy.ts";
import { useDucky } from "../lib/ducky.ts";
import { FormContext, useForm } from "../lib/forms.ts";
import { launchedOf, launchNotice } from "../lib/launch.ts";
import {
  age,
  designEntry,
  projectFor,
  projectProblem,
  offIn,
} from "../../shared/state/work.ts";
import { AgentLink } from "./AgentLink.tsx";
import { AskForChanges } from "./AskForChanges.tsx";
import { ClickState } from "./ClickNotes.tsx";
import { BotTag } from "./BotTag.tsx";
import { DesignHistory } from "./DesignHistory.tsx";
import { StepsToCode } from "./DesignSteps.tsx";
import { DesignText, Folded } from "./DesignText.tsx";
import { Opinion } from "./Opinion.tsx";
import { WithoutYou } from "./WithoutYou.tsx";
import { Reason, Status, ActButton } from "./ui.tsx";

type Change = Exclude<DesignRequest, { type: "open" | "start" | "challenge" }>;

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
      read("design", designDetail, {
        values: { id: design.id },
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

// Opens the file in its tool, which changes nothing in Ducky.
function useOpening(id: string, tool: string) {
  const { notify, report } = useDucky();
  return useMutation({
    mutationFn: () => send("change-design", { type: "open", id }),
    onSuccess: () => report("Opened in " + tool),
    onError: (error) => notify(error.message, true),
  });
}

// Sends what the owner decided. `read` then reads the design again.
function useChange(
  design: ShownDesign,
  { builder, designer }: Record<"builder" | "designer", string>,
  read: () => Promise<void>,
) {
  const act = useClick();
  const form = useForm();
  const on = onDesign(design);
  const failed = useFailed({ on });
  const id = failed?.id;
  // The file can be another one than the one that the owner read.
  useEffect(() => {
    if (id) void read();
  }, [id]);
  return {
    // What failed last.
    failed: failed?.kind === "design" ? failed.request : undefined,
    off: useOff(on),
    act: (request: Change) =>
      act({
        ...{ kind: "design", title: design.title, request, on, form },
        again: { entry: designEntry(design), line: "design" },
        said(body) {
          void read();
          const sent = "Sent to " + designer;
          const started = builder + " started";
          const launched = launchedOf(body);
          if (launched)
            return launchNotice(
              launched,
              request.type === "send" || request.type === "change"
                ? sent
                : started,
            );
          return {
            approve: "Version approved",
            skip: started,
            stop: "Design stopped",
            send: sent,
            change: sent,
          }[request.type];
        },
      }),
  };
}

// The design of a task, and what the owner can do with it.
export const DesignReview = ({ design }: { design: ShownDesign }) => (
  <FormContext value={"design:" + design.id}>
    <Review design={design} />
  </FormContext>
);

function Review({ design }: { design: ShownDesign }) {
  const { data, show } = useDucky();
  const { id, path, designer, builder } = design;
  const nameOf = (id?: string) => data.bots?.find((b) => b.id === id);
  const author = nameOf(designer.botId);
  const name = author?.name ?? "The designer";
  const next = nameOf(builder.botId)?.name ?? "the builder";
  const agent = data.agents.find((a) => a.id === designer.agentId);
  const { file, opinion, state, ...reading } = useFile(design);
  const { shown, newer, showLatest, readAgain } = reading;
  const tool = orchestratorNames[designer.orchestrator];
  const opening = useOpening(id, tool);
  const {
    act,
    failed,
    off: busy,
  } = useChange(
    design,
    {
      builder: nameOf(builder.botId)?.name ?? "Builder",
      designer: name,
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
  const opensFiles =
    toolOf(designer.orchestrator).opensFiles &&
    !data.cannotShow?.tools?.includes(designer.orchestrator);
  const moved =
    failed?.type === "approve" && shown && shown.version !== failed.version;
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
    here && !demoMode && opensFiles && (
      <button
        key="file"
        className="secondary"
        disabled={opening.isPending}
        onClick={() => opening.mutate()}
      >
        <ArrowUpRight />
        Open the file in {tool}
      </button>
    ),
    agent && <AgentLink key="agent" agent={agent} name={name} />,
    here && !opensFiles && (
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
      <ClickState on={onDesign(design)}>
        <Status tone={tone}>
          {label}
          {"at" in state && " · " + age(state.at)}
        </Status>
      </ClickState>
      {detail && <p className={tone}>{detail}</p>}
      <WithoutYou entry={{ kind: "Design", value: { ...design, state } }} />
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
          off={busy}
          send={act}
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
      {moved && (
        <p className="waiting">
          The file changed, so nothing was approved. This is the new version.
        </p>
      )}
      <Reason>{busy}</Reason>
      {askable && (
        <div className="decision">
          <span>
            A teammate can look for problems first. This is optional.
            <Reason projectId={project?.id}>
              {blocked ? undefined : problem}
            </Reason>
          </span>
          <ActButton
            className="secondary"
            disabled={!shown || newer || !!blocked || !project || !!problem}
            off={busy}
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
          </ActButton>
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
          off={busy}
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
          <ActButton
            className="primary"
            disabled={!shown || newer || !!blocked || same || (!back && !!off)}
            off={busy}
            onClick={() =>
              shown && act({ type: "approve", id, version: shown.version })
            }
          >
            <Rocket />
            {back ? `Approve for ${next}` : `Approve and start ${next}`}
          </ActButton>
        </div>
      )}
      {state.kind === "missing" && !challenged && !back && (
        <div className="decision">
          <span>
            {next} can also work from the task.
            <Reason projectId={project?.id}>{off}</Reason>
          </span>
          <ActButton
            className="secondary"
            disabled={!file.data || !!blocked || !!off}
            off={busy}
            onClick={() => act({ type: "skip", id })}
          >
            <FastForward />
            Start {next} without a design
          </ActButton>
        </div>
      )}
      {decided && state.changed && (
        <div className="decision">
          <span>{next} is not told about it.</span>
          <ActButton
            className="secondary"
            disabled={!shown || newer || !!blocked}
            off={busy}
            onClick={() =>
              shown && act({ type: "approve", id, version: shown.version })
            }
          >
            Approve this version
          </ActButton>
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
          <ActButton
            className="secondary"
            off={busy}
            onClick={() => act({ type: "stop", id })}
          >
            <Square />
            Stop here
          </ActButton>
        </div>
      )}
    </div>
  );
}
