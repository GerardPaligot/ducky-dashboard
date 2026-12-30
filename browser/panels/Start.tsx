import { useRef } from "react";
import { type Action } from "../../shared/schema/runs.ts";
import { NewAgent } from "../components/NewAgent.tsx";
import { RunProject, type RunPlace } from "../components/RunProject.tsx";
import { useDucky } from "../lib/ducky.ts";
import { accountWarning } from "../lib/launch.ts";
import { withPull, type Popup } from "../lib/popup.ts";
import { useClick, useOff } from "../lib/clicking.ts";
import { useForm, useKept } from "../lib/forms.ts";
import { placesFor } from "../lib/run-places.ts";
import { key, taskCheckout, toolsOf, type Entry } from "../lib/work.ts";

type Props = { entry: Entry };

type StartAction = Extract<Action, { type: "start" }>;

// Starts a run from outside a project. The task can still belong to one.
function Start({ entry }: Props) {
  const { close, data, finish, go } = useDucky();
  const act = useClick();
  const form = useForm();
  const on = [key(entry)];
  const off = useOff(on);
  const bound =
    entry.kind === "Task" ? taskCheckout(entry.value, data) : undefined;
  const home = bound && data.projects?.find((p) => p.sourceId === bound);
  const [chosen, choose] = useKept<string | undefined>("chosen", undefined);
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
        off={off}
        submit={(run: StartAction) => {
          const { orchestrator } = run;
          const { title } = entry.value;
          const accepted = act({
            ...{ kind: "action", request: run, title, on, form },
            again: { kind: "start", entry },
            start: {
              ...{ title, orchestrator, projectId: home ? home.id : undefined },
              taskId: entry.kind === "Task" ? entry.value.id : undefined,
            },
            said: (body) =>
              "Run started" +
              accountWarning(
                (body as { accountChanged?: boolean } | undefined)
                  ?.accountChanged === true,
                orchestrator,
              ),
          });
          if (!accepted) return;
          finish();
          go("Overview");
        }}
      />
    </>
  );
}

export const start: Popup<Props> = {
  className: "project-form launch-form",
  origin: ({ entry }) => (entry.kind === "Task" ? entry : undefined),
  form: ({ entry }) => "start:" + key(entry),
  renew: withPull,
  Content: Start,
};
