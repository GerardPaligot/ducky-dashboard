import { instructionLimit } from "../../shared/schema/launch.ts";
import { type NewWork } from "../lib/written.ts";

// The goal of new work, for a project without a task list.
export const WorkFields = ({
  work: { setText, setTitle, text, title },
}: {
  work: NewWork;
}) => (
  <>
    <label>
      <span>
        Title <small>Required</small>
      </span>
      <input
        value={title}
        maxLength={200}
        placeholder="Count the words of a note"
        onChange={(e) => setTitle(e.target.value)}
      />
    </label>
    <label>
      <span>
        What must the agent do? <small>Required</small>
      </span>
      <textarea
        rows={5}
        value={text}
        maxLength={instructionLimit.project}
        placeholder="What must change, and how you will see that it works…"
        onChange={(e) => setText(e.target.value)}
      />
    </label>
    <small className="help">
      This is the goal of the work. The review, the fixes and the final check
      read it too, and it does not change after the start.
    </small>
  </>
);
