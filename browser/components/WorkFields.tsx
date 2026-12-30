import { instructionLimit } from "../../shared/schema/launch.ts";
import { type NewWork } from "../lib/written.ts";

// The goal of new work, or an idea to evaluate.
export const WorkFields = ({
  work: { idea, setText, setTitle, text, title },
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
        placeholder={idea ? "Read a note aloud" : "Count the words of a note"}
        onChange={(e) => setTitle(e.target.value)}
      />
    </label>
    <label>
      <span>
        {idea ? "What is the idea?" : "What must the agent do?"}{" "}
        <small>Required</small>
      </span>
      <textarea
        rows={5}
        value={text}
        maxLength={instructionLimit.project}
        placeholder={
          idea
            ? "The problem, what you would build, and what makes it worth it…"
            : "What must change, and how you will see that it works…"
        }
        onChange={(e) => setText(e.target.value)}
      />
    </label>
    <small className="help">
      {idea
        ? "Ducky keeps this text as a task of the project, and it does not change after the start. To give the test more or less than 30 minutes, write it here."
        : "This is the goal of the work. The review, the fixes and the final check read it too, and it does not change after the start."}
    </small>
  </>
);
