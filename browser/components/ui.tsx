import { useDucky } from "../lib/ducky.ts";
import { agentsOff } from "../../shared/services.ts";
import {
  ArrowRight,
  CircleCheck,
  CircleDashed,
  CircleDot,
  CircleX,
} from "lucide-react";
import { type ComponentProps, type ReactNode, type Ref } from "react";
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

// A button for a work that another click can keep off. It keeps the focus meanwhile, and
// `Reason` says `off` below it.
export const ActButton = ({
  off,
  onClick,
  ...props
}: ComponentProps<"button"> & { off?: string | false }) => (
  <button
    {...props}
    aria-disabled={off ? true : undefined}
    onClick={off ? undefined : onClick}
  />
);

// Says why the buttons above it are disabled. `projectId` is the project whose agents are
// meant, if it is not the one on screen.
export function Reason({
  children,
  projectId,
}: {
  children?: string;
  projectId?: string;
}) {
  const { projectId: here } = useDucky();
  const id = projectId ?? here;
  if (!children) return null;
  return (
    <small className="muted block">
      {children}
      <ServicesLink reason={children} projectId={id} />
    </small>
  );
}

// Where the owner chooses an agent tool, after the reason that says that there is none.
export function ServicesLink({
  projectId,
  reason,
}: {
  projectId?: string;
  reason?: string;
}) {
  const { show } = useDucky();
  if (reason !== agentsOff || !projectId) return null;
  return (
    <>
      {" "}
      <button
        className="inline-action services-link"
        onClick={() => show({ kind: "services", projectId })}
      >
        Open Services
      </button>
    </>
  );
}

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
  ref,
  children,
}: {
  title: string;
  count: number;
  note?: string;
  go?: () => void;
  ref?: Ref<HTMLElement>;
  children: ReactNode;
}) {
  return (
    <section ref={ref}>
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
