import { Dialog } from "@base-ui/react/dialog";
import { useDucky } from "../lib/ducky.ts";
import { type SilentComputer } from "../lib/missingTools.ts";
import { pageHash } from "../lib/navigation.ts";
import { type Popup } from "../lib/popup.ts";
import { ago } from "../lib/work.ts";
import { waitingForComputer } from "../../shared/waiting.ts";

// The computer when the card was opened.
type Props = { asked: SilentComputer };

function SilentComputerDialog({ asked }: Props) {
  const { data, show } = useDucky();
  // The work of every project, also from the page of one of them.
  const now = waitingForComputer(data).find((c) => c.id === asked.id);
  const isBack = data.computers?.some(
    (c) => c.id === asked.id && c.state === "ready",
  );
  const { awaySince, items, name, reason } = now ?? asked;
  return (
    <>
      <Dialog.Title>{name}</Dialog.Title>
      <p role="status" className={isBack ? undefined : "waiting"}>
        {isBack
          ? `${name} is back. What waits for it goes on by itself.`
          : `${reason ?? `${name} does not answer.`} The last answer was ${ago(awaySince)}.`}
      </p>
      <h3>What waits</h3>
      <ul className="list-disc pl-5" aria-label="What waits">
        {items.map(({ item, title }, i) => (
          <li key={item + i} className="wrap-anywhere">
            {title}
          </li>
        ))}
      </ul>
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
