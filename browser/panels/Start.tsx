import { ActionState } from "../components/ActionState.tsx";
import { NewAgent } from "../components/NewAgent.tsx";
import { useDucky } from "../lib/ducky.ts";
import { accountWarning } from "../lib/launch.ts";
import { type Popup } from "../lib/popup.ts";
import { useAction } from "../lib/runs.ts";
import { crashProject } from "../lib/services.ts";
import { checkoutOf, taskCheckout, toolsOf, type Entry } from "../lib/work.ts";

type Props = { entry: Entry };

// Starts a run from outside a project. The task can still belong to one.
function Start({ entry }: Props) {
  const { close, data, finish, go, projectId, report } = useDucky();
  const action = useAction((accountChanged, run) => {
    finish();
    go("Overview");
    report(
      "Run started" +
        (run.type === "start"
          ? accountWarning(accountChanged, run.orchestrator)
          : ""),
    );
  });
  const bound =
    entry.kind === "Task" ? taskCheckout(entry.value, data) : undefined;
  const at =
    entry.kind === "Issue"
      ? crashProject(entry.value, data, projectId)
      : undefined;
  const home = bound && data.projects?.find((p) => p.sourceId === bound);
  return (
    <>
      <NewAgent
        tools={toolsOf(
          data,
          at?.sourceId ?? bound ?? checkoutOf(data)?.id,
          at ?? (home || undefined),
        )}
        home={home || undefined}
        at={at}
        data={data}
        cancel={close}
        entry={entry}
        busy={action.isPending}
        submit={action.mutate}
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
