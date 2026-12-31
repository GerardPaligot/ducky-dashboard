import { Dialog } from "@base-ui/react/dialog";
import { X } from "lucide-react";
import { type GardenCleanup } from "../../shared/schema/garden.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { DiscussNote } from "../components/Discuss.tsx";
import { CleanupCard, GardenFailed } from "../components/GardenCleanup.tsx";
import { useOwnWords } from "../components/useCompass.ts";
import {
  useGarden,
  useOpenWork,
  type GardenChange,
} from "../components/useGarden.ts";
import { useKeptFocus } from "../components/useKeptFocus.ts";
import { useDucky } from "../lib/ducky.ts";
import { gardenTitle } from "../../shared/state/garden.ts";
import { type Popup } from "../lib/popup.ts";
import { counted } from "../../shared/state/stage-line.ts";

// `at` is the proposal that the owner comes back to.
type Props = { projectId: string; at?: string };

// Where the owner decides about what the Gardener found in a project.
function GardenPanel({ projectId }: Props) {
  const { data, go } = useDucky();
  const change = useGarden(projectId);
  const { act, busy, cleanups, failed, look } = change;
  const project = data.projects?.find((p) => p.id === projectId);
  return (
    <>
      <Dialog.Title>{gardenTitle}</Dialog.Title>
      {project && <p className="place">{project.name}</p>}
      <DiscussNote projectId={projectId} />
      {look?.state.kind === "stopped" && (
        <div className="lesson panel">
          <div className="lesson-part">
            <p>
              The Gardener gave no answer.{" "}
              <span className="waiting">{look.state.reason}</span>
            </p>
            <div className="lesson-actions">
              <button
                className="secondary"
                aria-disabled={busy}
                aria-label="Close the look"
                onClick={() => act({ type: "close", id: look.id })}
              >
                <X />
                Close
              </button>
              <button
                className="secondary"
                onClick={() => go("Projects", projectId, "workflow")}
              >
                Open Workflow
              </button>
            </div>
            <GardenFailed failed={failed} of={(r) => r.type === "close"} />
          </div>
        </div>
      )}
      {project && cleanups.length > 0 ? (
        <Found key={cleanups[0].look} {...{ change, cleanups, project }} />
      ) : (
        look?.state.kind !== "stopped" && <p>Nothing to decide any more.</p>
      )}
    </>
  );
}

function Found({
  change,
  cleanups,
  project,
}: {
  change: GardenChange;
  cleanups: GardenCleanup[];
  project: DuckyProject;
}) {
  const focus = useKeptFocus<HTMLDivElement>(".lesson");
  const words = useOwnWords(cleanups[0].look);
  const { again, open, unread } = useOpenWork(project.id);
  return (
    <div {...focus}>
      {/* It takes the focus of a button that goes. */}
      <div className="lesson garden" tabIndex={-1}>
        {unread && (
          <p role="alert" className="failed">
            {unread} Other work can change the same files.{" "}
            <button className="inline-action" onClick={again}>
              Try again
            </button>
          </p>
        )}
        <div className="panel">
          <p className="lesson-part">
            Each cleanup that you accept has its own pull request, with the rule
            that prevents it from coming back. Only you merge it.
          </p>
          <ol>
            {cleanups.map((cleanup, i) => (
              <CleanupCard
                key={cleanup.id}
                {...{ change, cleanup, open, project, words }}
                number={i + 1}
              />
            ))}
          </ol>
        </div>
        {!!open?.unread && (
          <p className="muted">
            Ducky could not read {counted(open.unread, "part")} of the open
            work, so more work can change the same files.
          </p>
        )}
      </div>
    </div>
  );
}

export const garden: Popup<Props> = {
  className: "lesson-panel",
  Content: GardenPanel,
};
