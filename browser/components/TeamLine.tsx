import { useState } from "react";
import { botsOf } from "../../shared/bots.ts";
import { type FolderCheck } from "../../shared/schema/folders.ts";
import { teamId } from "../../shared/schema/team.ts";
import { type OrchestratorId } from "../../shared/schema/tools.ts";
import { firstChoice, teamName } from "../../shared/team.ts";
import { useDucky } from "../lib/ducky.ts";
import { useTeamCopy, type Places } from "../lib/team.ts";
import { Choice } from "./Choice.tsx";
import { useFolderCommenter } from "./Commenter.tsx";
import { CopiedBots, CopyNotes } from "./CopiedBots.tsx";

// Whether a new project starts with a copy of My team.
export function useTeamLine({
  folder,
  held,
  failure,
}: {
  folder: FolderCheck;
  held?: Places;
  failure?: string;
}) {
  const { data } = useDucky();
  const [wanted, setWanted] = useState<boolean>();
  const copy = useTeamCopy({
    ...{ from: teamId, to: folder.id, repository: folder.repository },
    ...{ held, failure },
  });
  const { bots } = held ?? data;
  const team = botsOf(bots, teamId);
  const kept = botsOf(bots, folder.id);
  const offered = team.length > 0 && !kept.length;
  // For a project that is in Ducky, the answer decides nothing. It only says who posts.
  const commenting = useFolderCommenter(
    folder.id,
    offered && (!folder.added || !!wanted),
  );
  const { data: commenter, isFetching } = commenting.poster;
  // The owner already decided once about a project that is in Ducky.
  const first = folder.added
    ? { start: false, reason: "This project is in Ducky already." }
    : firstChoice(folder.repository, commenter);
  // It must not change while the owner reaches for Add.
  const checking =
    offered &&
    wanted === undefined &&
    !folder.added &&
    isFetching &&
    !commenter;
  const start = wanted ?? first.start;
  return {
    ...{ checking, commenting, copy, kept, offered, start },
    // It is no reason to start with the team.
    reason: folder.added && start ? undefined : first.reason,
    // The line is there when My team has bots.
    shown: team.length > 0 || copy.arrived,
    copying: offered && start && !checking,
    choose: setWanted,
  };
}

type Line = ReturnType<typeof useTeamLine>;

export function TeamLine({
  line,
  tools,
  open,
  toggle,
  onChange,
}: {
  line: Line;
  // The ones that the project will have.
  tools: OrchestratorId[];
  open: boolean;
  toggle: () => void;
  onChange: () => void;
}) {
  const { checking, choose, commenting, copy, copying, kept, start } = line;
  if (!line.shown) return null;
  if (!line.offered)
    return (
      <Choice
        name="Bots"
        text={
          <>
            <b>
              {copy.arrived
                ? `Copied from ${teamName}`
                : `Keeps its ${kept.length} ${kept.length === 1 ? "bot" : "bots"}`}
            </b>
            {!copy.arrived && (
              <small>
                This folder already has bots. They stay as they are, with their
                workflow, and Ducky copies nothing.
              </small>
            )}
          </>
        }
      />
    );
  const names = copy.copy.bots.map((b) => b.name);
  const { poster } = commenting;
  return (
    <Choice
      name="Bots"
      open={open}
      change={toggle}
      text={
        checking ? (
          <span role="status">Checking whose repository this is…</span>
        ) : (
          <>
            <b>{start ? "Start with my team" : "No bots for now"}</b>
            <small>
              {line.reason}{" "}
              {!start && poster.isError && !poster.isFetching && (
                <button
                  className="inline-action"
                  onClick={() => poster.refetch()}
                >
                  Retry
                </button>
              )}
            </small>
            {copying && (
              <>
                <small>
                  {names.length
                    ? new Intl.ListFormat("en").format(names)
                    : "Choose at least one bot, or No bots for now."}
                </small>
                {copy.reading && (
                  <small role="status">
                    Checking the tools and accounts of these bots…
                  </small>
                )}
                <CopyNotes copy={copy} commenting={commenting} />
              </>
            )}
          </>
        )
      }
      after={
        copying && (
          <CopiedBots copy={copy} tools={tools} place={{}} hidden={!open} />
        )
      }
    >
      <div className="flex flex-wrap gap-3">
        {[true, false].map((value) => (
          <label key={String(value)}>
            <input
              type="radio"
              name="bots"
              checked={!checking && start === value}
              onChange={() => {
                choose(value);
                onChange();
              }}
            />
            {value ? "Start with my team" : "No bots for now"}
          </label>
        ))}
      </div>
    </Choice>
  );
}
