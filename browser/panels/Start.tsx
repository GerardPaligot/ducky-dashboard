import { useRef, useState } from "react";
import { openedTerminal } from "../../shared/launches.ts";
import { ActionState } from "../components/ActionState.tsx";
import { NewAgent } from "../components/NewAgent.tsx";
import { RunProject, type RunPlace } from "../components/RunProject.tsx";
import { useDucky } from "../lib/ducky.ts";
import { accountWarning } from "../lib/launch.ts";
import { type Popup } from "../lib/popup.ts";
import { useAction } from "../lib/runs.ts";
import { placesFor } from "../lib/run-places.ts";
import { taskCheckout, toolsOf, type Entry } from "../lib/work.ts";

type Props = { entry: Entry };

// Starts a run from outside a project. The task can still belong to one.
function Start({ entry }: Props) {
  const { close, data, finish, go, report } = useDucky();
  const action = useAction((accountChanged, run, terminal) => {
    finish();
    go("Overview");
    report(
      terminal && run.type === "start"
        ? openedTerminal(run.orchestrator)
        : "Run started" +
            (run.type === "start"
              ? accountWarning(accountChanged, run.orchestrator)
              : ""),
    );
  });
  const bound =
    entry.kind === "Task" ? taskCheckout(entry.value, data) : undefined;
  const home = bound && data.projects?.find((p) => p.sourceId === bound);
  const [chosen, choose] = useState<string>();
  const kept = useRef<RunPlace["kept"]["current"]>({});
  const places = placesFor(entry, data);
  // The project of the task wins.
  const sourceId = bound ?? (places.length === 1 ? places[0].id : chosen);
  const at = data.sources?.find((s) => s.id === sourceId);
  // The repository of a pull request already names its project.
  const asks = !bound && (entry.kind !== "PR" || places.length > 1);
  return (
    <>
      <NewAgent
        // No account or tool of another project stays.
        key={at?.id ?? ""}
        tools={toolsOf(data, at?.id, home || undefined)}
        place={{
          ...{ at, kept, bound: !!bound },
          field: asks && (
            <RunProject
              places={places}
              value={at?.id}
              choose={choose}
              focus={!!chosen}
            />
          ),
        }}
        home={home || undefined}
        data={data}
        cancel={close}
        entry={entry}
        busy={action.isPending}
        submit={action.mutate}
        confirmed={action.reset}
      />
      <ActionState action={action} />
    </>
  );
}

export const start: Popup<Props> = {
  className: "project-form launch-form",
  origin: ({ entry }) => (entry.kind === "Task" ? entry : undefined),
  Content: Start,
};
