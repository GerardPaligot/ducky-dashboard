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

const isFresh = (time: ReadTime) =>
  !time.failed && !!time.readAt && since(time.readAt) === "just now";

// When each project was read, for a page that asks them one by one. Those that were just
// read are said together, so that the line stays short.
export function ReadTimes({ times }: { times: ReadTime[] }) {
  if (!times.length) return null;
  const fresh = times.filter(isFresh).length;
  const parts = times
    .filter((t) => !isFresh(t))
    .map((t) => `${t.name} ${stateOf(t)}`);
  if (fresh === times.length) parts.push("All read just now");
  else if (fresh) parts.push(`${fresh} read just now`);
  return (
    <p className="muted" role="status">
      {parts.join(" · ")}
    </p>
  );
}
