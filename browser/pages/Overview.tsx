import { LayoutDashboard } from "lucide-react";
import { Agents } from "../components/Agents.tsx";
import { Away } from "../components/Away.tsx";
import { PlannedAgents } from "../components/Plans.tsx";
import { Section, Status } from "../components/ui.tsx";
import { UpNext } from "../components/UpNext.tsx";
import { Welcome } from "../components/Welcome.tsx";
import { useDucky } from "../lib/ducky.ts";
import { type Page } from "../lib/navigation.ts";
import { type View } from "../lib/view.ts";
import { approvedFilter, isApproved, queue } from "../lib/work.ts";
import { Attention } from "./Attention.tsx";
import { Issues } from "./Issues.tsx";
import { Pulls } from "./PullRequests.tsx";

function Overview() {
  const { data, filter, go, open } = useDucky();
  const { agents, issues, prs } = data;
  const attention = queue(data);
  const active = agents.filter((a) => a.status === "running" && !a.chat);
  const failed = prs.filter((p) => p.ci === "failed");
  const approved = prs.filter(isApproved);
  // `query` is what the filter of the page then starts with.
  const summaries: {
    page: Page;
    label: string;
    count: number;
    tone: string;
    query?: string;
  }[] = [
    {
      page: "Attention",
      label: "Running",
      count: active.length,
      tone: "running",
    },
    {
      page: "Attention",
      label: "Needs you",
      count: attention.length,
      tone: "waiting",
    },
    {
      page: "Pull requests",
      label: "CI failed",
      count: failed.length,
      tone: "failed",
      query: "failed",
    },
    {
      page: "Pull requests",
      label: "Approved",
      count: approved.length,
      tone: "passed",
      query: approvedFilter,
    },
  ];
  return (
    <>
      <Welcome />
      <Away />
      <div className="summaries">
        {summaries.map(({ page, label, count, tone, query }) => (
          <button
            key={label}
            onClick={() => {
              go(page);
              if (query) filter.setQuery(query);
            }}
          >
            <Status tone={tone}>{label}</Status>
            <strong>{count}</strong>
          </button>
        ))}
      </div>
      <Section
        title="Needs attention"
        count={attention.length}
        go={() => go("Attention")}
      >
        <Attention data={data} items={attention.slice(0, 4)} open={open} />
      </Section>
      <UpNext />
      <PlannedAgents />
      <Section title="Agents" count={agents.length}>
        <Agents
          data={data}
          list={[...active, ...agents.filter((a) => !active.includes(a))].slice(
            0,
            6,
          )}
          open={open}
        />
      </Section>
      <Section
        title="Pull requests"
        count={prs.length}
        go={() => go("Pull requests")}
      >
        <Pulls data={data} list={prs.slice(0, 4)} open={open} />
      </Section>
      <Issues list={issues} overview />
    </>
  );
}

export const overview: View<"Overview"> = {
  name: "Overview",
  icon: LayoutDashboard,
  group: "Workspace",
  Content: Overview,
};
