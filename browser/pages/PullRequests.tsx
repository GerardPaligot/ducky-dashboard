import { reviewLabel } from "../lib/labels.ts";
import { Checks, Empty } from "../components/ui.tsx";
import { type Open } from "../lib/navigation.ts";
import { label, prEntry, pullRepository } from "../lib/work.ts";
import { repositoryOf } from "../../shared/links.ts";
import { type PR, type Snapshot } from "../../shared/schema.ts";

export function Pulls({
  data,
  list,
  open,
}: {
  data: Snapshot;
  list: PR[];
  open: Open;
}) {
  const several = list.some((p) => pullRepository(repositoryOf(p.url), data));
  return list.length ? (
    list.map((p) => (
      <button
        key={p.url}
        className={"row pull" + (several ? " named" : "")}
        onClick={() => open(prEntry(p))}
      >
        <code>
          <span>{pullRepository(repositoryOf(p.url), data)}</span> #{p.number}
        </code>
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
  data,
  list,
  query,
  matches,
  open,
}: {
  data: Snapshot;
  list: PR[];
  query: string;
  matches: (text: string) => boolean;
  open: Open;
}) {
  return (
    <>
      <p className="muted">
        Up to 50 authored and 50 review requests for each repository · Open PRs
      </p>
      <div className="panel">
        <Pulls
          data={data}
          list={list.filter((p) =>
            query === "approved · CI passed"
              ? p.ci === "passed" && p.review === "approved" && !p.draft
              : matches(
                  label(prEntry(p), data) +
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
