import { LayoutDashboard } from "lucide-react";
import { useRef } from "react";
import { Agents } from "../components/Agents.tsx";
import { Away } from "../components/Away.tsx";
import { CleanUpLine } from "../components/CleanUpLine.tsx";
import { PlannedAgents } from "../components/Plans.tsx";
import { Section, Status } from "../components/ui.tsx";
import { UpNext } from "../components/UpNext.tsx";
import { Welcome } from "../components/Welcome.tsx";
import { useDucky } from "../lib/ducky.ts";
import { usesCrashes } from "../lib/services.ts";
import { type View } from "../lib/view.ts";
import { approvedFilter, isApproved, redBranches } from "../lib/work.ts";
import { Attention } from "./Attention.tsx";
import { Issues } from "./Issues.tsx";
import { Pulls } from "./PullRequests.tsx";

function Overview() {
  const { data, filter, go, open } = useDucky();
  const { agents, issues, prs } = data;
  const active = agents.filter((a) => a.status === "running" && !a.chat);
  const failed = prs.filter((p) => p.ci === "failed");
  const approved = prs.filter(isApproved);
  const broken = redBranches(data, data);
  const agentList = useRef<HTMLElement>(null);
  const showPulls = (query: string) => {
    go("Pull requests");
    filter.setQuery(query);
  };
  const summaries = [
    {
      label: "Running",
      count: active.length,
      tone: "running",
      show: () => agentList.current?.scrollIntoView(),
    },
    {
      label: "CI failed",
      count: failed.length,
      tone: "failed",
      show: () => showPulls("failed"),
    },
    {
      label: "Approved",
      count: approved.length,
      tone: "passed",
      show: () => showPulls(approvedFilter),
    },
  ];
  return (
    <>
      <Welcome />
      <Away />
      {/* Only this. Each project has the rest of what needs the owner. */}
      {broken.length > 0 && (
        <Section title="Needs you" count={broken.length}>
          <Attention data={data} items={broken} open={open} />
        </Section>
      )}
      <div className="summaries">
        {summaries.map(({ label, count, tone, show }) => (
          <button key={label} onClick={show}>
            <Status tone={tone}>{label}</Status>
            <strong>{count}</strong>
          </button>
        ))}
      </div>
      <CleanUpLine />
      <UpNext />
      <PlannedAgents />
      <Section ref={agentList} title="Agents" count={agents.length}>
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
      {usesCrashes(data) && <Issues list={issues} overview />}
    </>
  );
}

export const overview: View<"Overview"> = {
  name: "Overview",
  icon: LayoutDashboard,
  group: "Workspace",
  Content: Overview,
};
