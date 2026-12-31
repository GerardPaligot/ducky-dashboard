import { Dialog } from "@base-ui/react/dialog";
import { useMutation } from "@tanstack/react-query";
import { remote } from "../lib/connection.ts";
import { checkComputer } from "../lib/tools.ts";
import { useDucky } from "../lib/ducky.ts";
import { type SilentComputer } from "../../shared/state/missingTools.ts";
import { pageHash } from "../lib/navigation.ts";
import { type Popup } from "../lib/popup.ts";
import { ago } from "../../shared/state/work.ts";
import { waitingForComputer } from "../../shared/waiting.ts";

// The computer when the card was opened.
type Props = { asked: SilentComputer };

function SilentComputerDialog({ asked }: Props) {
  const { data, show } = useDucky();
  // The work of every project, also from the page of one of them.
  const now = waitingForComputer(data).find((c) => c.id === asked.id);
  const isBack = data.computers?.some(
    (c) => c.id === asked.id && c.state === "ready" && !c.awaySince,
  );
  const { awaySince, items, name, reason } = now ?? asked;
  const checking = useMutation({ mutationFn: () => checkComputer(asked.id) });
  return (
    <>
      <Dialog.Title>{name}</Dialog.Title>
      <p role="status" className={isBack ? undefined : "waiting"}>
        {isBack
          ? `${name} is back. What waits for it goes on by itself.`
          : `${checking.data || reason || `${name} does not answer.`} The last answer was ${ago(awaySince)}.`}
      </p>
      <h3>What waits</h3>
      <ul className="list-disc pl-5" aria-label="What waits">
        {items.map(({ item, title }, i) => (
          <li key={item + i} className="wrap-anywhere">
            {title}
          </li>
        ))}
      </ul>
      {!isBack && !remote && (
        <button
          className="primary"
          disabled={checking.isPending}
          onClick={() => checking.mutate()}
        >
          {checking.isPending ? "Checking…" : "Check again"}
        </button>
      )}
      {checking.error && (
        <p role="alert" className="failed">
          {checking.error.message}
        </p>
      )}
      {!isBack && (
        <p>
          It still waits, and goes on by itself once the computer answers.{" "}
          <a
            className="inline-action"
            href={pageHash("Settings")}
            onClick={() => show()}
          >
            Open Settings
          </a>
        </p>
      )}
    </>
  );
}

export const silentComputer: Popup<Props> = { Content: SilentComputerDialog };
