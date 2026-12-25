import { findingOf, latestSend, openThreads } from "../../shared/findings.ts";
import { type Finding } from "../../shared/schema/findings.ts";
import { type PR } from "../../shared/schema/pulls.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { threads } from "./data/findings.ts";

const requestIds = new Map<string, string>();

// The same ID while nothing changed, as the server does.
function requestIdOf(...seen: unknown[]) {
  const key = JSON.stringify(seen);
  const id = requestIds.get(key) ?? crypto.randomUUID();
  requestIds.set(key, id);
  return id;
}

export const findingsIn = (data: Snapshot): Finding[] =>
  data.prs.flatMap((pr) => {
    const { headRefOid: head = "", url } = pr;
    const found = { head, threads: threads[url] ?? [] };
    const finding = findingOf(pr, found, data);
    const last = latestSend(pr, data)?.requestId;
    return finding
      ? [{ ...finding, requestId: requestIdOf(url, head, finding.open, last) }]
      : [];
  });

export const toSend = ({ url }: PR) =>
  openThreads({ head: "", threads: threads[url] }).map(({ id, comments }) => ({
    id,
    comments,
  }));

// The agent fixes the first comment and refuses the others. Returns what the pull
// request shows then.
export function answerThreads(url: string): Partial<PR> {
  threads[url] = threads[url].map((t, i) => ({
    ...t,
    resolved: t.resolved || i === 0,
    comments: t.comments + 1,
    answered: true,
  }));
  return { unresolved: threads[url].filter((t) => !t.resolved).length };
}
