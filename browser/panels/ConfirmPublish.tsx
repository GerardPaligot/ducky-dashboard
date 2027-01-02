import { FormNote } from "../components/ClickNotes.tsx";
import { ActButton, Reason } from "../components/ui.tsx";
import { onAgent, useClick, useOff } from "../lib/clicking.ts";
import { useForm, useKept } from "../lib/forms.ts";
import { tasksOf, toolOf } from "../../services/index.ts";
import { mayUseActive } from "../../shared/start-notes.ts";
import { Dialog } from "@base-ui/react/dialog";
import { publishLabel } from "../../shared/publish.ts";
import { type Agent } from "../../shared/schema/agents.ts";
import { orchestratorNames } from "../../shared/schema/tools.ts";
import { useDucky } from "../lib/ducky.ts";
import { usePrompts } from "../lib/prompts.ts";
import { PromptProblem } from "../components/Prompts.tsx";
import { warningIn } from "../lib/launch.ts";
import { withAgent, type Popup } from "../lib/popup.ts";
import { type Entry } from "../../shared/state/work.ts";

// The agent when the form opened, and the panel to return to.
type Props = { agent: Agent; source?: Entry };

function ConfirmPublish({ agent: asked, source }: Props) {
  const { close, data, finish } = useDucky();
  const agent = data.agents.find((a) => a.id === asked.id);
  const tool = orchestratorNames[asked.orchestrator];
  const act = useClick();
  const form = useForm();
  const on = onAgent(asked.id);
  const off = useOff(on);
  // A retry in the same form must never send a second message.
  const [requestId] = useKept("requestId", () => crypto.randomUUID(), {
    once: true,
  });
  const [choice, setChoice] = useKept<boolean | undefined>("choice", undefined);
  const unsent = agent?.unsent ?? asked.unsent!;
  const { branch, files, partOf, prNumber, taskId } = unsent;
  const draft = choice ?? unsent.draft;
  const ready =
    !!agent?.unsent &&
    !unsent.blocked &&
    ["idle", "done"].includes(agent.status);
  const asking = usePrompts<"publish">(
    agent?.unsent && {
      kind: "publish",
      request: {
        ...{ requestId, agentId: asked.id, draft },
        updatedAt: agent.updatedAt,
      },
    },
  );
  const { call } = asking;
  function send() {
    if (!call) return;
    const accepted = act({
      ...{ ...call, title: asked.title, on, form },
      again: { kind: "publish", agent: asked, source },
      said: (body) => "Request sent" + warningIn(body, asked.orchestrator),
    });
    if (accepted) finish(source && { kind: "inspect", entry: source });
  }
  return (
    <>
      <Dialog.Title>{publishLabel(unsent)}</Dialog.Title>
      <FormNote />
      <p>
        {asked.title} · {tool}
      </p>
      <div className="line">
        <span>Branch</span>
        <code className="min-w-0 text-right">{branch}</code>
      </div>
      <div className="line">
        <span>Changed files</span>
        <span>{files}</span>
      </div>
      {!prNumber && (
        <label className="related-option">
          <input
            type="checkbox"
            checked={draft}
            onChange={(e) => setChoice(e.target.checked)}
          />
          Open as a draft
        </label>
      )}
      {!prNumber && !taskId && (
        <p>
          Ducky does not know the task of this work, so the pull request will
          not link one.
        </p>
      )}
      {!prNumber &&
        partOf &&
        !tasksOf(partOf).prompts.partOf(partOf, unsent.repository) && (
          <p>
            This is a part of a bigger task, so the pull request does not link
            that task.
          </p>
        )}
      <p>The agent receives this message. Ducky itself changes nothing.</p>
      {toolOf(asked.orchestrator).activeAccount && !asked.account && (
        <p>{mayUseActive(asked.orchestrator)}</p>
      )}
      <PromptProblem {...asking} />
      <pre className="whole">{asking.prompts.at(0)?.text}</pre>
      {!ready && (
        <p role="alert">
          {agent?.unsent?.blocked ??
            "This agent has no work to send now. Close this form and check the agent."}
        </p>
      )}
      <Reason>{off}</Reason>
      <div className="flex justify-end gap-2">
        <button className="secondary" onClick={close}>
          Cancel
        </button>
        <ActButton
          className="primary"
          off={off}
          disabled={!ready || !call}
          onClick={send}
        >
          Send
        </ActButton>
      </div>
    </>
  );
}

export const publish: Popup<Props> = {
  className: "project-form launch-form",
  origin: ({ source }) => source,
  form: ({ agent }) => "publish:" + agent.id,
  renew: withAgent,
  Content: ConfirmPublish,
};
