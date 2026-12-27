import { type ReactNode, type Ref } from "react";

// One choice of a summary. Its options are open when Ducky cannot choose alone, or when
// the owner asks.
export function Choice({
  name,
  text,
  open,
  change,
  changeRef,
  children,
  after,
}: {
  name: string;
  text: ReactNode;
  open?: boolean;
  // Absent when there is nothing to choose.
  change?: () => void;
  changeRef?: Ref<HTMLButtonElement>;
  children?: ReactNode;
  // Stays there while the options are closed.
  after?: ReactNode;
}) {
  return (
    <div className="choice" role="group" aria-label={name}>
      <div className="line">
        <div>
          <div className="label">{name}</div>
          {text}
        </div>
        {change && (
          <button
            ref={changeRef}
            className="secondary"
            aria-label={"Change " + name.toLowerCase()}
            aria-expanded={open}
            onClick={change}
          >
            Change
          </button>
        )}
      </div>
      {open && children}
      {after}
    </div>
  );
}
