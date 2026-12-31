import {
  ChevronRight,
  CircleAlert,
  CircleCheck,
  CircleDashed,
} from "lucide-react";
import { type ReactNode } from "react";
import { type Mark } from "../../shared/state/setup-line.ts";
import { useKeptFocus } from "./useKeptFocus.ts";

const marks = {
  on: { name: "On", Icon: CircleCheck },
  off: { name: "Off", Icon: CircleDashed },
  you: { name: "Needs you", Icon: CircleAlert },
};

// A line with a name and its state, that a click opens. Its content is there from the first
// time that it opens, so that nothing in it is lost once it is closed again.
export function Line({
  id,
  title,
  result,
  tone,
  mark,
  explain,
  open,
  read,
  toggle,
  children,
}: {
  id: string;
  title: string;
  result: ReactNode;
  tone?: string;
  mark?: Mark;
  // The icon that explains it.
  explain?: ReactNode;
  open: boolean;
  // It was open before.
  read: boolean;
  toggle: () => void;
  children: ReactNode;
}) {
  const area = useKeptFocus<HTMLDetailsElement>("summary");
  const { Icon, name } = marks[mark ?? "on"];
  return (
    <details
      className="task-line"
      data-line={id}
      data-mark={mark}
      open={open}
      {...area}
    >
      <summary
        onClick={(e) => {
          e.preventDefault();
          toggle();
        }}
      >
        <ChevronRight aria-hidden />
        {mark && <Icon className="line-mark" role="img" aria-label={name} />}
        <h3>{title}</h3>
        {explain}
        <span className={tone}>{result}</span>
      </summary>
      {(open || read) && (
        <div role="region" aria-label={title}>
          {children}
        </div>
      )}
    </details>
  );
}
