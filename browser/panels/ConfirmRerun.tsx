import { codeName } from "../../services/index.ts";
import { Dialog } from "@base-ui/react/dialog";
import { useMutation } from "@tanstack/react-query";
import { type Health, type RerunRequest } from "../../shared/schema/health.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { client, holding, isHeld } from "../lib/client.ts";
import { Refused, send } from "../lib/connection.ts";
import { useDucky } from "../lib/ducky.ts";
import { useGone } from "../lib/gone.ts";
import { canRerun, withRerun } from "../lib/health.ts";
import { type Popup } from "../lib/popup.ts";

// The branch when the form opened.
type Props = { health: Health; projectId: string };

function ConfirmRerun({ health, projectId }: Props) {
  const { close, data, finish, notify, refresh, report } = useDucky();
  const { branch, commit, repository } = health;
  const name = codeName(repository);
  const unconfirmed = `Ducky did not answer, so it is not confirmed that the checks run. Look on ${name}.`;
  const gone = useGone();
  const asking = useMutation({
    mutationKey: holding("rerun"),
    retry: false,
    mutationFn: async (request: RerunRequest) => {
      try {
        await send("/api/health/rerun", request, unconfirmed);
      } catch (error) {
        throw error instanceof Refused ? error : new Error(unconfirmed);
      }
      // A refresh can take seconds, and the button must not be there meanwhile.
      client.setQueryData<Snapshot>(
        ["snapshot"],
        (old) => old && withRerun(old, commit),
      );
    },
    onSuccess() {
      if (!gone.current) finish();
      report(`The checks of ${branch} run again`);
    },
    onError(error) {
      if (gone.current) notify(error.message, true);
    },
    onSettled: () => void refresh(),
  });
  const { error, isPending: busy } = asking;
  const ready = canRerun(health, data);
  return (
    <>
      <Dialog.Title>Run the checks of {branch} again?</Dialog.Title>
      <div className="line">
        <span>Repository</span>
        <span className="min-w-0 text-right">{repository}</span>
      </div>
      <div className="line">
        <span>Commit</span>
        <code>{commit.slice(0, 7)}</code>
      </div>
      <p>
        Ducky then writes to {name}: it asks to run the checks of this commit
        again, with your {name} account. It changes no code.
      </p>
      {!ready && !busy && (
        <p role="alert">
          The state of {branch} changed, so there is nothing to run again. Close
          this form.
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
            if (!isHeld("rerun")) asking.mutate({ projectId, commit });
          }}
        >
          {busy ? `Asking ${name}…` : "Run them again"}
        </button>
      </div>
    </>
  );
}

export const rerun: Popup<Props> = { Content: ConfirmRerun };
