import { Dialog } from "@base-ui/react/dialog";
import { useMutation } from "@tanstack/react-query";
import {
  gatewayNote,
  type UpdateRequest,
} from "../../shared/schema/updates.ts";
import { Changes } from "../components/Version.tsx";
import { send } from "../lib/connection.ts";
import { useDucky } from "../lib/ducky.ts";
import { type Popup } from "../lib/popup.ts";
import { short } from "../lib/update.ts";

type Props = Pick<UpdateRequest, "type">;

function ConfirmUpdate({ type }: Props) {
  const { close, update } = useDucky();
  const { status } = update;
  const request = useMutation({
    mutationFn: (wanted: UpdateRequest) => send("/api/update", wanted),
    onSettled: () => void update.refresh(),
  });
  const target = type === "update" ? status?.offer : status?.previous;
  if (!target)
    return <Dialog.Title>This version is not offered any more</Dialog.Title>;
  const restores = type === "rollback" && status?.previous?.restores;
  return (
    <>
      <Dialog.Title>
        {type === "update" ? "Update to " : "Return to "}
        {short(target.commit)}?
      </Dialog.Title>
      {type === "update" && status?.offer && (
        <div className="version">
          <Changes offer={status.offer} />
        </div>
      )}
      {type === "update" && status?.other && (
        <p className="waiting">
          This is the first version from {status.repository}. It can run any
          code on this Mac. Your database, projects, bots and paired devices
          stay, and you can return to the previous version.
        </p>
      )}
      <p>
        Ducky stays available until it restarts, then is away for a few seconds,
        or some minutes on a busy Mac. Running agents are not affected.
      </p>
      {type === "update" && status?.offer?.gateway && (
        <>
          <p className="waiting">{gatewayNote}</p>
          <pre>{status.offer.gatewayCommands?.join("\n")}</pre>
        </>
      )}
      {type === "rollback" &&
        (restores ? (
          <p className="waiting">
            The database changed its format since then. If the previous version
            cannot read it, Ducky uses the copy of{" "}
            {new Date(restores).toLocaleString([], {
              dateStyle: "medium",
              timeStyle: "short",
            })}
            . You would lose what you changed in Ducky after that, such as
            project links and paired devices.
          </p>
        ) : (
          <p>The changes that you made in Ducky since then are kept.</p>
        ))}
      {type === "rollback" && status?.previous?.services && (
        <p className="waiting">
          The previous version was made for another version of the macOS
          services. Ducky keeps the current services. If something does not
          work, update again.
        </p>
      )}
      <button
        className="primary"
        disabled={request.isPending}
        onClick={() =>
          request.mutate(
            {
              ...{ type, commit: target.commit },
              // The server refuses it if another one is chosen now.
              repository: type === "update" ? status?.repository : undefined,
            },
            { onSuccess: close },
          )
        }
      >
        {type === "update" ? "Confirm update" : "Confirm return"}
      </button>
      {request.isError && (
        <p className="failed" role="alert">
          {request.error.message}
        </p>
      )}
    </>
  );
}

export const version: Popup<Props> = { Content: ConfirmUpdate };
