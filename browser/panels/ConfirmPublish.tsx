import { toolOf } from "../../services/index.ts";
import { mayUseActive } from "../components/Accounts.tsx";
import { Dialog } from "@base-ui/react/dialog";
import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { z } from "zod";
import { publishLabel, publishPrompt } from "../../shared/publish.ts";
import { type Agent } from "../../shared/schema/agents.ts";
import {
  publication,
  type PublishRequest,
} from "../../shared/schema/publish.ts";
import { orchestratorNames } from "../../shared/schema/tools.ts";
import { holding, isHeld } from "../lib/client.ts";
import { send } from "../lib/connection.ts";
import { useDucky } from "../lib/ducky.ts";
import { useGone } from "../lib/gone.ts";
import { accountWarning } from "../lib/launch.ts";
import { type Popup } from "../lib/popup.ts";
import { type Entry } from "../lib/work.ts";

const refused = "The request is not confirmed.";

const answer = z.object({
  publication: publication.pick({ status: true }),
  accountChanged: z.boolean().optional(),
});

// The agent when the form opened, and the panel to return to.
type Props = { agent: Agent; source?: Entry };

function ConfirmPublish({ agent: asked, source }: Props) {
  const { close, data, finish, notify, refresh, report } = useDucky();
  const agent = data.agents.find((a) => a.id === asked.id);
  const tool = orchestratorNames[asked.orchestrator];
  const gone = useGone();
  const publishing = useMutation({
    mutationKey: holding("publish"),
    retry: false,
    mutationFn: async (request: PublishRequest) => {
      const result = answer.safeParse(
        await send("/api/publish", request, refused),
      );
      if (!result.success) throw new Error(refused);
      return result.data;
    },
    onSuccess({ publication: { status }, accountChanged = false }) {
      if (!gone.current) finish(source && { kind: "inspect", entry: source });
      if (status === "started")
        report(
          "Request sent" + accountWarning(accountChanged, asked.orchestrator),
        );
      else notify(`Not confirmed. Check the agent in ${tool}.`);
    },
    onSettled: () => void refresh(),
  });
  const { error, isPending: busy } = publishing;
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
      {toolOf(asked.orchestrator).activeAccount && !asked.account && (
        <p>{mayUseActive(asked.orchestrator)}</p>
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
          {error.message}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <button className="secondary" onClick={close}>
          Cancel
        </button>
        <button
          className="primary"
          disabled={!ready || busy}
          onClick={() => {
            if (!isHeld("publish"))
              publishing.mutate({
                requestId,
                agentId: asked.id,
                updatedAt: agent!.updatedAt,
                draft,
                prompt,
              });
          }}
        >
          {busy ? "Sending…" : "Send"}
        </button>
      </div>
    </>
  );
}

export const publish: Popup<Props> = {
  className: "project-form launch-form",
  origin: ({ source }) => source,
  Content: ConfirmPublish,
};
