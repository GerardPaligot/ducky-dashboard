import { since } from "../../shared/state/work.ts";

export type ReadTime = {
  id: string;
  name: string;
  // Absent until it was read.
  readAt?: string;
  failed: boolean;
  waiting: boolean;
};

const stateOf = ({ readAt, failed, waiting }: ReadTime) =>
  failed
    ? "could not be read"
    : readAt
      ? "read " + since(readAt)
      : waiting
        ? "reading"
        : "not read yet";

// When each project was read, for a page that asks them one by one.
export function ReadTimes({ times }: { times: ReadTime[] }) {
  if (!times.length) return null;
  return (
    <p className="muted" role="status">
      {times.map((t) => `${t.name} ${stateOf(t)}`).join(" · ")}
    </p>
  );
}
