import { Dialog } from "@base-ui/react/dialog";
import { useState } from "react";
import { publishLabel, publishPrompt } from "../../shared/publish.ts";
import { type Agent } from "../../shared/schema/agents.ts";
import { type PublishRequest } from "../../shared/schema/publish.ts";
import { orchestratorNames } from "../../shared/schema/tools.ts";

export function ConfirmPublish({
  asked,
  agent,
  busy,
  error,
  submit,
  cancel,
}: {
  // The agent when the form opened, and as it is now.
  asked: Agent;
  agent?: Agent;
  busy: boolean;
  error?: string;
  submit: (request: PublishRequest) => void;
  cancel: () => void;
}) {
  // A retry in the same form must never send a second message.
  const [requestId] = useState(() => crypto.randomUUID());
  const [choice, setChoice] = useState<boolean>();
  const unsent = agent?.unsent ?? asked.unsent!;
  const { branch, files, prNumber, taskId } = unsent;
  const draft = choice ?? unsent.draft;
  const prompt = publishPrompt(unsent, draft);
  const ready =
    !!agent?.unsent &&
    !unsent.blocked &&
    ["idle", "done"].includes(agent.status);
  return (
    <>
      <Dialog.Title>{publishLabel(unsent)}</Dialog.Title>
      <p>
        {asked.title} · {orchestratorNames[asked.orchestrator]}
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
            disabled={busy}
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
      <p>The agent receives this message. Ducky itself changes nothing.</p>
      {asked.orchestrator === "orca" && !asked.account && (
        <p>Orca may use its active account.</p>
      )}
      <pre className="whole">{prompt}</pre>
      {!ready && !busy && (
        <p role="alert">
          {agent?.unsent?.blocked ??
            "This agent has no work to send now. Close this form and check the agent."}
        </p>
      )}
      {error && (
        <p role="alert" className="failed">
          {error}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <button className="secondary" onClick={cancel}>
          Cancel
        </button>
        <button
          className="primary"
          disabled={!ready || busy}
          onClick={() =>
            submit({
              requestId,
              agentId: asked.id,
              updatedAt: agent!.updatedAt,
              draft,
              prompt,
            })
          }
        >
          {busy ? "Sending…" : "Send"}
        </button>
      </div>
    </>
  );
}
