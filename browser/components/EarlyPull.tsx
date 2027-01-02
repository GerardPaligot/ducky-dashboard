import { settingNames, stackNames } from "../../shared/setting-names.ts";
import { useQuery } from "@tanstack/react-query";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { canStack, type CanStack } from "../../shared/schema/workflows.ts";
import { read } from "../lib/connection.ts";
import { useDucky } from "../lib/ducky.ts";
import { useWorkflowChange } from "../lib/workflows.ts";
import { ClickNote } from "./ClickNotes.tsx";
import { Choose, InEach } from "./Choose.tsx";
import { Explain } from "./Explain.tsx";

// Whether the pull request of an early task waits for the one before it, or opens on it.
export function EarlyPull({
  project,
  inTeam,
}: {
  project: DuckyProject;
  inTeam: boolean;
}) {
  return inTeam ? (
    <InEach name={settingNames.stack} />
  ) : (
    <InProject project={project} />
  );
}

function InProject({ project: { sourceId } }: { project: DuckyProject }) {
  const { data } = useDucky();
  const { act } = useWorkflowChange();
  const form = "stacks " + sourceId;
  const on = data.workflows?.stacking?.some((s) => s.sourceId === sourceId);
  // Where the bots review changes the answer.
  const place = data.workflows?.places?.find((p) => p.sourceId === sourceId);
  const {
    data: found,
    error: unread,
    refetch,
  } = useQuery<CanStack>({
    queryKey: ["stacks", sourceId, place?.in],
    retry: false,
    // The server checks again when the owner chooses it. What stops the choice can be over.
    staleTime: ({ state }) => (state.data?.can ? 600_000 : 0),
    queryFn: ({ signal }) =>
      read(`/api/stacks?${new URLSearchParams({ sourceId })}`, canStack, {
        ...{ signal, failure: "Ducky could not check this repository." },
      }),
  });
  const no = found && !found.can ? found : undefined;
  const failed = unread?.message ?? (no?.failed && no.why);
  return (
    <>
      <Choose
        name={settingNames.stack}
        explain={<Explain of="earlyPull" />}
        options={[
          { value: "after", name: stackNames.off },
          {
            ...{ value: "stack", name: stackNames.on },
            // One that is on stays the choice, and the reason is below it.
            disabled: !found?.can,
          },
        ]}
        value={on ? "stack" : "after"}
        choose={(value) =>
          act({ type: "stacking", sourceId, on: value === "stack" }, form)
        }
      />
      {failed ? (
        <p role="alert" className="failed">
          {failed}{" "}
          <button className="inline-action" onClick={() => void refetch()}>
            Try again
          </button>
        </p>
      ) : (
        no && <small>{no.why}</small>
      )}
      <ClickNote form={form} />
    </>
  );
}
