import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { agentPR } from "../../shared/links.ts";
import { type Agent } from "../../shared/schema/agents.ts";
import {
  agentChanges,
  filePatch,
  type AgentChanges,
} from "../../shared/schema/changes.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { demoMode } from "../lib/connection.ts";
import { demoChanges, demoPatch } from "../lib/demo.ts";
import { type Open } from "../lib/navigation.ts";
import { prEntry } from "../lib/work.ts";
import { Checks } from "./ui.tsx";

async function get(agent: Agent, file?: string) {
  const query = new URLSearchParams({ id: agent.id, ...(file && { file }) });
  const response = await fetch("/api/changes?" + query);
  const body = await response.json();
  if (!response.ok)
    throw new Error(
      typeof body.error === "string" ? body.error : "Cannot read the changes.",
    );
  return body;
}

export const readChanges = async (agent: Agent) =>
  demoMode ? demoChanges(agent) : agentChanges.parse(await get(agent));

const tone = (line: string) =>
  line.startsWith("+")
    ? "added"
    : line.startsWith("-")
      ? "removed"
      : line.startsWith("@@")
        ? "place"
        : undefined;

export function Patch({
  agent,
  path,
  version = agent.updatedAt,
}: {
  agent: Agent;
  path: string;
  // Reads the patch again when it changes.
  version?: string | number;
}) {
  const patch = useQuery({
    queryKey: ["patch", agent.id, version, path],
    placeholderData: (old) => old,
    retry: false,
    queryFn: async () =>
      demoMode
        ? demoPatch(agent, path)
        : filePatch.parse(await get(agent, path)),
  });
  if (patch.isPending) return <p className="muted">Reading…</p>;
  if (patch.isError)
    return (
      <p role="alert" className="failed">
        {patch.error.message}
      </p>
    );
  const lines = patch.data.patch.split("\n");
  const start = lines.findIndex((line) => line.startsWith("@@"));
  return (
    <>
      <pre className="patch">
        {start < 0
          ? "No text to show for this file."
          : lines.slice(start).map((line, i) => (
              <span key={i} className={tone(line)}>
                {line + "\n"}
              </span>
            ))}
      </pre>
      {patch.data.cut && (
        <p className="muted">This file is too long to show in full.</p>
      )}
    </>
  );
}

export const FileCounts = ({
  file,
}: {
  file: Pick<AgentChanges["files"][number], "added" | "removed">;
}) =>
  file.added !== undefined && (
    <>
      <i className="passed">+{file.added}</i>{" "}
      <i className="failed">−{file.removed}</i>
    </>
  );

function File({
  agent,
  file,
}: {
  agent: Agent;
  file: AgentChanges["files"][number];
}) {
  const [opened, setOpened] = useState(false);
  return (
    <details onToggle={(e) => setOpened(e.currentTarget.open)}>
      <summary>
        <span className="break-anywhere">{file.path}</span>
        <code>
          {file.status !== "changed" && file.status + " "}
          <FileCounts file={file} />
        </code>
      </summary>
      {opened && <Patch agent={agent} path={file.path} />}
    </details>
  );
}

export function Changes({
  agent,
  data,
  open,
}: {
  agent: Agent;
  data: Snapshot;
  open: Open;
}) {
  const changes = useQuery({
    // A new message or status can come with new edits.
    queryKey: ["changes", agent.id, agent.updatedAt],
    placeholderData: (old) => old,
    retry: false,
    queryFn: () => readChanges(agent),
  });
  const pr = agentPR(agent, data.prs);
  const sharing = data.agents.filter(
    (a) => a !== agent && agent.cwd && a.cwd === agent.cwd,
  ).length;
  const { files = [], hidden = 0, base } = changes.data ?? {};
  return (
    <section className="changes-list">
      <h2>
        Changes
        {changes.data && <code>{files.length + hidden} files</code>}
      </h2>
      {pr?.ci && (
        <button className="row" onClick={() => open(prEntry(pr))}>
          <Checks pr={pr} />
          <b>CI on #{pr.number}</b>
        </button>
      )}
      {!pr && (
        <p className="muted">No linked pull request, so no CI results yet.</p>
      )}
      {changes.isPending ? (
        <p className="muted">Reading the checkout…</p>
      ) : changes.isError ? (
        <p role="alert" className="failed">
          {changes.error.message}
        </p>
      ) : (
        <>
          <p className="muted">
            {files.length ? "Compared with " : "Nothing differs from "}
            {base}.
            {sharing > 0 &&
              ` This checkout is shared with ${sharing} other ${sharing === 1 ? "agent" : "agents"}, so some changes may be theirs.`}
          </p>
          {files.map((file) => (
            <File key={file.path} agent={agent} file={file} />
          ))}
          {hidden > 0 && <p className="muted">And {hidden} more files.</p>}
        </>
      )}
    </section>
  );
}
