import { FormNote } from "../components/ClickNotes.tsx";
import { ActButton, Reason } from "../components/ui.tsx";
import { onRun } from "../lib/clicking.ts";
import { codeName } from "../../services/index.ts";
import { Dialog } from "@base-ui/react/dialog";
import { repositoryOf } from "../../shared/links.ts";
import { orchestratorNames } from "../../shared/schema/tools.ts";
import { type ShownRun } from "../../shared/schema/workflows.ts";
import { mergesItself } from "../../shared/workflows-deciders.ts";
import { stepNames } from "../../shared/workflows-words.ts";
import { useDucky } from "../lib/ducky.ts";
import { type Popup } from "../lib/popup.ts";
import { pullLabel, type Entry } from "../../shared/state/work.ts";
import { resumeOf, useWorkflowChange } from "../lib/workflows.ts";

// The workflow when the form opened, and the panel to return to.
type Props = { run: ShownRun; source?: Entry };

function ConfirmResume({ run, source }: Props) {
  const { close, data, finish } = useDucky();
  const { act, off } = useWorkflowChange({
    on: onRun(run),
    again: { kind: "resume", run, source },
    done: () => finish(source && { kind: "inspect", entry: source }),
  });
  const { id, pull, title, unsure = [] } = run;
  const one = unsure.length === 1;
  const final = unsure.includes("final");
  const home = data.projects?.find((p) => p.id === run.projectId);
  const automatic = !run.byYou && !!home && mergesItself(home.sourceId, data);
  const messages = unsure.filter(
    (step) => step !== "review" && step !== "final",
  );
  // A review and a final check start agents. The other steps are messages to the author.
  const review = unsure.includes("review");
  const request = pull
    ? `pull request ${pullLabel(pull.number, repositoryOf(pull.url), data)}`
    : "its pull request";
  const writer = data.assignments?.find((a) => a.requestId === id);
  return (
    <>
      <Dialog.Title>Resume this workflow?</Dialog.Title>
      <FormNote />
      <p className="wrap-anywhere">{title}</p>
      <p className="waiting">
        Ducky was restored from a copy, and cannot tell if it already asked for{" "}
        {one ? "this step. It" : "these steps. They"} may run twice:
      </p>
      <ul className="list-disc pl-5" aria-label="May run twice">
        {unsure.map((step) => (
          <li key={step}>{stepNames[step]}</li>
        ))}
      </ul>
      {review && (
        <p>
          The review starts new agents. First look for agents of this project
          that already review{" "}
          {run.local
            ? "this task"
            : `${request}, and for their comments on ${codeName()}`}
          .
        </p>
      )}
      {final && (
        <p>
          The final check is a message in the conversation with the Chief of
          Staff, and can send the work to another agent. First look in this
          conversation, and for agents of this project that already finish{" "}
          {request}.{" "}
          {automatic
            ? "After the answer Merge, Ducky merges, as you chose for this project."
            : "Ducky does not merge it. You do."}
        </p>
      )}
      {messages.length > 0 && (
        <p>
          {review || final
            ? messages.length === 1
              ? "The other step is a message"
              : "Each other step is a message"
            : one
              ? "It is a message"
              : "Each one is a message"}{" "}
          to the agent that wrote the code. First check its conversation
          {writer && ` in ${orchestratorNames[writer.orchestrator]}`}
          {pull && `, and ${request}`}.
        </p>
      )}
      <p>
        When you resume it, all the steps that you approved are back, with the
        same bots and prompts.
      </p>
      <Reason>{off}</Reason>
      <div className="flex justify-end gap-2">
        <button className="secondary" onClick={close}>
          Cancel
        </button>
        <ActButton
          className="primary"
          off={off}
          onClick={() => act(resumeOf(run))}
        >
          Resume
        </ActButton>
      </div>
    </>
  );
}

export const resume: Popup<Props> = {
  origin: ({ source }) => source,
  form: ({ run }) => "resume:" + run.id,
  renew: ({ run, ...props }, { workflows }) => ({
    ...props,
    run: workflows?.runs.find((r) => r.id === run.id) ?? run,
  }),
  Content: ConfirmResume,
};
