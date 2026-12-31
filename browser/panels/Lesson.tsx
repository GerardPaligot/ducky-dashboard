import { Dialog } from "@base-ui/react/dialog";
import { needsDecision } from "../../shared/lessons.ts";
import { DiscussNote } from "../components/Discuss.tsx";
import { LessonCard } from "../components/Lesson.tsx";
import { useLessonChange } from "../components/useLessons.ts";
import { useDucky } from "../lib/ducky.ts";
import { useGone } from "../lib/gone.ts";
import { type Popup } from "../lib/popup.ts";

// `at` is the proposal that the owner comes back to.
type Props = { projectId: string; at?: string };

// Where the owner decides about the rules that an agent proposes for a project.
function LessonPanel({ projectId }: Props) {
  const { data, finish } = useDucky();
  const gone = useGone();
  const change = useLessonChange(projectId);
  const { lesson } = change;
  const project = data.projects?.find((p) => p.id === projectId);
  return (
    <>
      <Dialog.Title>Rules from the reviews</Dialog.Title>
      <DiscussNote projectId={projectId} />
      {project && lesson && needsDecision(lesson) ? (
        <LessonCard
          {...{ change, lesson, project }}
          closed={() => {
            if (!gone.current) finish();
          }}
        />
      ) : (
        <p>Nothing to decide any more.</p>
      )}
    </>
  );
}

export const lesson: Popup<Props> = {
  className: "lesson-panel",
  Content: LessonPanel,
};
