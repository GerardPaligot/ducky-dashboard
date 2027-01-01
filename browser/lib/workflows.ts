import {
  type ShownRun,
  type WorkflowRequest,
} from "../../shared/schema/workflows.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { linkOf } from "../../shared/follow-sync.ts";
import { teamNameOf } from "../../shared/team.ts";
import { onDesign, onRun, useClick, useOff } from "./clicking.ts";
import { type Again } from "./clicks.ts";
import { useDucky } from "./ducky.ts";
import { useForm } from "./forms.ts";
import { useEdit } from "./team.ts";
import { designEntry, runEntry } from "../../shared/state/work.ts";

const notices: Record<
  Exclude<WorkflowRequest["type"], "answering" | "approving" | "merging">,
  string
> = {
  save: "Workflow saved",
  stop: "Workflow stopped",
  dismiss: "Workflow dismissed",
  resume: "Workflow resumed",
  guard: "List saved",
  answer: "Your answer goes to the agent soon",
  reply: "Your answer goes to the agent soon",
  tried: "Marked as done",
  done: "Marked as done",
  recheck: "A new final check starts soon",
  nothingLeft: "A new final check starts soon",
  rule: "Choice saved",
  review: "The review starts soon",
  place: "Choice saved",
  refining: "Choice saved",
  stacking: "Choice saved",
  improve: "The author corrects them soon",
  resend: "The findings go out again soon",
  anyway: "The workflow goes on without the missing answers",
  replaced: "Secret marked as replaced",
};

const noticeOf = (request: WorkflowRequest, data: Snapshot) =>
  request.type === "merging"
    ? request.by === "lead"
      ? "Ducky merges from now on"
      : "You merge from now on"
    : request.type === "answering"
      ? {
          later: "You answer first from now on, then the Chief of Staff",
          lead: "The Chief of Staff answers from now on",
          team: `Same as ${teamNameOf(data, linkOf(data, request.sourceId)?.team ?? "")} from now on`,
          you: "You answer from now on",
        }[request.by]
      : request.type === "approving"
        ? {
            later: "You approve first from now on, then the Chief of Staff",
            lead: "The Chief of Staff approves the designs from now on",
            you: "You approve the designs from now on",
          }[request.by]
        : request.type === "anyway" && request.head
          ? "The workflow goes on with this pull request"
          : notices[request.type];

// The stop on screen, so that an old page cannot resume a later one.
export const resumeOf = ({ id, state }: ShownRun): WorkflowRequest => ({
  ...{ type: "resume", id },
  at: state.kind === "stopped" ? state.at : undefined,
});

// Changes the workflow of a project, or of a task. `on` is the work whose buttons it has.
// `done` runs at the click, or once the owner answered the question of its team. A dialog gives
// `again`, which shows it once more after a failure.
export function useWorkflowChange({
  on = [],
  done,
  again,
}: { on?: string[]; done?: () => void; again?: Again } = {}) {
  const { data, report, shown } = useDucky();
  const act = useClick();
  const own = useForm();
  const edit = useEdit();
  const off = useOff(on);
  // The work or the project that a request is about.
  function about(request: WorkflowRequest) {
    if (!("id" in request)) {
      const { sourceId } = request.type === "save" ? request.workflow : request;
      const project = data.projects?.find((p) => p.sourceId === sourceId);
      return {
        title: project?.name ?? teamNameOf(data, sourceId),
        scope: `${request.type} ${sourceId}`,
      };
    }
    const { id } = request;
    const views = [shown, data];
    const run = views
      .flatMap((v) => v.workflows?.runs ?? [])
      .find((r) => r.id === id);
    // Its first agent can be blocked before it has a workflow.
    const design = views
      .flatMap((v) => v.designs ?? [])
      .find((d) => d.builder.requestId === id);
    return {
      title: run?.title ?? design?.title ?? "Workflow",
      on: run
        ? onRun(run)
        : design
          ? onDesign(design)
          : on.length
            ? on
            : ["Workflow:" + id],
      place: run
        ? { entry: runEntry(run) }
        : design && { entry: designEntry(design) },
      // Only for the small choices of a work, whose note stands there.
      ...((request.type === "tried" || request.type === "replaced") && {
        scope: "Workflow:" + id,
      }),
    };
  }
  return {
    busy: !!off || edit.busy,
    off,
    // `form` names the control of a setting, for its note.
    act(request: WorkflowRequest, form = own) {
      const plain = () => {
        const accepted = act({
          ...{ kind: "workflow", request, form, again, ...about(request) },
          said: () => noticeOf(request, data),
        });
        if (accepted) done?.();
      };
      // The other ones are not in a team.
      if (["save", "rule", "place"].includes(request.type))
        edit.send({
          ...{ edit: { on: "workflow", request }, plain },
          done() {
            done?.();
            report(noticeOf(request, data));
          },
        });
      else plain();
    },
  };
}
