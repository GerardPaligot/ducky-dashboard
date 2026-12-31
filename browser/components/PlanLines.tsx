import { ChevronRight } from "lucide-react";
import { type ReactNode } from "react";
import { type PlanLine } from "../../shared/state/plans-between.ts";
import { Status } from "./ui.tsx";

// The plans of a project when there are several, one line for each. With `children` a line
// opens there. Else a click leads to it.
export const PlanLines = ({
  lines,
  opened,
  choose,
  children,
}: {
  lines: PlanLine[];
  opened?: string;
  choose: (line: PlanLine) => void;
  children?: (line: PlanLine) => ReactNode;
}) => (
  <section className="plan-lines" aria-label="Plans">
    <h2>
      Plans
      <code>{lines.length}</code>
    </h2>
    <ul>
      {lines.map((line) => {
        const { label, name, progress, tone, topic } = line;
        const isOpen = topic === opened;
        return (
          <li key={topic} className="panel">
            <button
              className="row plan-line"
              aria-expanded={children && isOpen}
              onClick={() => choose(line)}
            >
              {children && <ChevronRight />}
              <b>{name}</b>
              <span>
                <small>{progress}</small>
                <Status tone={tone}>{label}</Status>
              </span>
              {/* It leads to another tab, as the other rows with it at the end. */}
              {!children && <ChevronRight />}
            </button>
            {isOpen && children?.(line)}
          </li>
        );
      })}
    </ul>
  </section>
);
