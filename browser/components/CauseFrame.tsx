import { useState, type ReactNode } from "react";
import { repairsSomething } from "../../shared/results.ts";
import { ClickNote } from "./ClickNotes.tsx";
import { useKeptFocus } from "./useKeptFocus.ts";

// What caused the problem that a task or a pull request repairs, or the choice of it. Only
// the owner says it.
export function CauseFrame({
  title,
  form,
  current,
  remove,
  offer,
  question,
  children,
}: {
  // Of the task or the pull request that repairs the problem.
  title: string;
  form: string;
  // The link to the saved cause.
  current?: ReactNode;
  remove: () => void;
  // The button when the title says that something is repaired, and else.
  offer: string;
  question: string;
  // The choice, which closes itself.
  children: (close: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const area = useKeptFocus<HTMLElement>("button");
  const repairs = repairsSomething(title);
  const show = () => setOpen(true);
  const close = () => setOpen(false);
  return (
    <section className="caused-by" aria-label="Caused by" {...area}>
      {(open || current || repairs) && <h3>Caused by</h3>}
      {current && (
        <p className="cause">
          {current}
          {!open && (
            <>
              <button className="secondary" onClick={show}>
                Change
              </button>
              <button className="secondary" onClick={remove}>
                Remove
              </button>
            </>
          )}
        </p>
      )}
      {!current &&
        !open &&
        (repairs ? (
          <>
            <p className="muted">
              This seems to repair something. Ducky records nothing without your
              choice.
            </p>
            <button className="secondary" onClick={show}>
              {offer}
            </button>
          </>
        ) : (
          <button className="textbtn" onClick={show}>
            {question}
          </button>
        ))}
      {open && (
        <>
          {children(close)}
          <button className="textbtn" onClick={close}>
            Cancel
          </button>
        </>
      )}
      <ClickNote form={form} />
    </section>
  );
}
