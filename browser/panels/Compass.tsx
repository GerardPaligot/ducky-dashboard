import { Dialog } from "@base-ui/react/dialog";
import { CompassFiles, Proposal } from "../components/Compass.tsx";
import { CompassPaths } from "../components/CompassPaths.tsx";
import { TestPart } from "../components/CompassTest.tsx";
import { DiscussNote } from "../components/Discuss.tsx";
import { useCompass } from "../components/useCompass.ts";
import { compassTitle } from "../../shared/state/compass.ts";
import { useDucky } from "../lib/ducky.ts";
import { type Popup } from "../lib/popup.ts";

// `at` is the proposal that the owner comes back to.
type Props = { projectId: string; at?: string };

// The principles and the goals of a project: its files, what an agent proposes, and the test.
function CompassPanel({ projectId }: Props) {
  const { data } = useDucky();
  const change = useCompass(projectId);
  const { again, unread, view } = change;
  const project = data.projects?.find((p) => p.id === projectId);
  return (
    <>
      <Dialog.Title>{compassTitle}</Dialog.Title>
      {project && <p className="place">{project.name}</p>}
      <DiscussNote projectId={projectId} />
      {unread && (
        <p role="alert" className="failed">
          {unread}{" "}
          <button className="inline-action" onClick={again}>
            Try again
          </button>
        </p>
      )}
      {!view && !unread && <p role="status">Reading the files…</p>}
      {project && view && (
        <div className="compass">
          <Proposal {...{ change, project, view }} />
          <CompassFiles {...{ project, view }} />
          <TestPart {...{ change, project, view }} />
          <CompassPaths {...{ change, view }} />
        </div>
      )}
    </>
  );
}

export const compass: Popup<Props> = {
  className: "lesson-panel compass-panel",
  Content: CompassPanel,
};
