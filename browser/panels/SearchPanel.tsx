import { Dialog } from "@base-ui/react/dialog";
import { useState } from "react";
import { Empty } from "../components/ui.tsx";
import { useDucky } from "../lib/ducky.ts";
import { type Popup } from "../lib/popup.ts";
import { entriesOf } from "../lib/snapshots.ts";
import { key, label } from "../../shared/state/work.ts";
import { pages } from "../pages/index.ts";

function SearchPanel() {
  const { go, open, shown } = useDucky();
  const [query, setQuery] = useState("");
  const matches = (s: string) => s.toLowerCase().includes(query.toLowerCase());
  const results = [
    ...pages
      .filter((p) => matches(p.name))
      .map(({ name }) => ({
        id: name,
        label: "Page",
        title: name,
        choose: () => go(name),
      })),
    ...entriesOf(shown)
      .filter((e) => matches(key(e) + " " + e.value.title))
      .map((e) => ({
        id: key(e),
        label:
          e.kind === "PR"
            ? label(e, shown)
            : e.kind === "Split"
              ? "Sub tasks"
              : e.kind === "End"
                ? "Mark as done"
                : e.kind === "Roadmap"
                  ? "Plan"
                  : e.kind === "Lesson"
                    ? "Rules"
                    : e.kind === "TeamLesson"
                      ? "Lesson"
                      : e.kind === "Compass"
                        ? "Principles"
                        : e.kind === "Garden"
                          ? "Cleanups"
                          : e.kind === "Own"
                            ? "Start"
                            : e.kind === "Refused"
                              ? "Refused commands"
                              : e.kind,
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

export const search: Popup<{}> = { Content: SearchPanel };
