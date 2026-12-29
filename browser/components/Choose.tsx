import { useId, type ReactNode } from "react";
import { inEach } from "../lib/workflowLines.ts";

// A choice between a few values, with the current one selected.
export function Choose<Value extends string>({
  name,
  explain,
  options,
  value,
  choose,
}: {
  name: string;
  explain?: ReactNode;
  options: { value: Value; name: string; disabled?: boolean }[];
  value: Value;
  choose: (value: Value) => void;
}) {
  const id = useId();
  return (
    <div className="choose-line" role="group" aria-labelledby={id}>
      <span>
        <b id={id}>{name}</b>
        {explain}
      </span>
      <span className="scope">
        {options.map((option) => (
          <button
            key={option.value}
            type="button"
            aria-pressed={option.value === value}
            disabled={option.disabled}
            onClick={() => option.value !== value && choose(option.value)}
          >
            {option.name}
          </button>
        ))}
      </span>
    </div>
  );
}

// The place of a choice that each project makes for itself.
export const InEach = ({ name }: { name: string }) => (
  <div className="choose-line">
    <b>{name}</b>
    <span className="muted">{inEach}</span>
  </div>
);
