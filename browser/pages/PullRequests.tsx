import { reviewLabel } from "../lib/labels.ts";
import { Checks, Empty } from "../components/ui.tsx";
import { type Open } from "../lib/navigation.ts";
import { prEntry } from "../lib/work.ts";
import { type PR } from "../../shared/schema.ts";

export function Pulls({ list, open }: { list: PR[]; open: Open }) {
  return list.length ? (
    list.map((p) => (
      <button key={p.url} className="row pull" onClick={() => open(prEntry(p))}>
        <code>#{p.number}</code>
        <b>{p.title}</b>
        <Checks pr={p} />
        <span className={"review " + p.review}>
          {p.draft ? "Draft" : reviewLabel[p.review]}
        </span>
      </button>
    ))
  ) : (
    <Empty>No pull requests here.</Empty>
  );
}

export function PullRequests({
  list,
  query,
  matches,
  open,
}: {
  list: PR[];
  query: string;
  matches: (text: string) => boolean;
  open: Open;
}) {
  return (
    <>
      <p className="muted">
        Up to 50 authored and 50 review requests · Open PRs
      </p>
      <div className="panel">
        <Pulls
          list={list.filter((p) =>
            query === "approved · CI passed"
              ? p.ci === "passed" && p.review === "approved" && !p.draft
              : matches(
                  "#" +
                    p.number +
                    " " +
                    p.title +
                    " " +
                    p.ci +
                    " " +
                    reviewLabel[p.review],
                ),
          )}
          open={open}
        />
      </div>
    </>
  );
}
