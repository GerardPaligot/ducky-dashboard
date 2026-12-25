import {
  ArrowRight,
  CircleCheck,
  CircleDashed,
  CircleDot,
  CircleX,
} from "lucide-react";
import { type ReactNode } from "react";
import { type PR } from "../../shared/schema/pulls.ts";

const checkIcon = {
  failed: CircleX,
  passed: CircleCheck,
  pending: CircleDashed,
  unknown: CircleDot,
};

export function Status({
  tone,
  children,
}: {
  tone: string;
  children: ReactNode;
}) {
  return (
    <span className={"status " + tone}>
      <i />
      {children}
    </span>
  );
}

// Marks the agent whose result the owner chose.
export const Kept = () => <span className="kept">Kept</span>;

// Says why the buttons above it are disabled.
export const Reason = ({ children }: { children?: string }) =>
  children ? <small className="muted block">{children}</small> : null;

export function Empty({ children }: { children: ReactNode }) {
  return <div className="empty">{children}</div>;
}

export function Checks({ pr }: { pr: PR }) {
  if (!pr.ci) return null;
  const Icon = checkIcon[pr.ci];
  const count = pr.checks?.length;
  return (
    <span className={"checks " + pr.ci} title={pr.ci}>
      <Icon />
      {count
        ? pr.checks?.filter((c) => c.status === "passed").length + "/" + count
        : pr.ci}
    </span>
  );
}

export function Section({
  title,
  count,
  note,
  go,
  children,
}: {
  title: string;
  count: number;
  note?: string;
  go?: () => void;
  children: ReactNode;
}) {
  return (
    <section>
      <h2>
        {title}
        <code>{count}</code>
        {go && (
          <button className="textbtn ml-auto" onClick={go}>
            View all <ArrowRight />
          </button>
        )}
      </h2>
      {note && <p className="muted">{note}</p>}
      <div className="panel">{children}</div>
    </section>
  );
}
