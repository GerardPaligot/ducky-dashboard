import { Dialog } from "@base-ui/react/dialog";
import { useState } from "react";
import { Empty } from "../components/ui.tsx";
import { pages, type Open, type Page } from "../lib/navigation.ts";
import {
  agentEntry,
  issueEntry,
  key,
  label,
  planEntry,
  prEntry,
  taskEntry,
} from "../lib/work.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";

export function SearchPanel({
  data,
  open,
  go,
}: {
  data: Snapshot;
  open: Open;
  go: (page: Page) => void;
}) {
  const [query, setQuery] = useState("");
  const matches = (s: string) => s.toLowerCase().includes(query.toLowerCase());
  const entries = [
    ...data.agents.map(agentEntry),
    ...data.tasks.map(taskEntry),
    ...data.prs.map(prEntry),
    ...data.issues.map(issueEntry),
    ...(data.plans?.list ?? []).map(planEntry),
  ];
  const results = [
    ...pages
      .filter(matches)
      .map((p) => ({ id: p, label: "Page", title: p, choose: () => go(p) })),
    ...entries
      .filter((e) => matches(key(e) + " " + e.value.title))
      .map((e) => ({
        id: key(e),
        label: e.kind === "PR" ? label(e, data) : e.kind,
        title: e.value.title,
        choose: () => open(e),
      })),
  ].slice(0, 20);
  return (
    <>
      <Dialog.Title>Jump to</Dialog.Title>
      <input
        autoFocus
        aria-label="Search"
        value={query}
        placeholder="Search pages, agents, tasks, PRs…"
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") results[0]?.choose();
        }}
      />
      {results.length ? (
        results.map((r) => (
          <button className="row" key={r.id} onClick={r.choose}>
            <code>{r.label}</code>
            <b>{r.title}</b>
          </button>
        ))
      ) : (
        <Empty>No matches</Empty>
      )}
    </>
  );
}
