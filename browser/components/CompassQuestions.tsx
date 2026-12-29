import { Save } from "lucide-react";
import { type Compass } from "../../shared/schema/compass.ts";
import { CompassFailed } from "./CompassLine.tsx";
import { type CompassChange, type useOwnWords } from "./useCompass.ts";

// What an agent asks when there are too few decisions to propose a principle.
export function CompassQuestions({
  act,
  busy,
  failed,
  proposal: { id, questions },
  words,
}: Pick<CompassChange, "act" | "busy" | "failed"> & {
  proposal: Compass;
  words: ReturnType<typeof useOwnWords>;
}) {
  if (!questions.length) return null;
  return (
    <div>
      <h3>Questions</h3>
      <p className="muted">
        One answer is enough to propose again. You can leave the others.
      </p>
      <div className="panel">
        <ol>
          {questions.map(({ answer, id: question, options, situation }, i) => {
            const text = words.of(question)?.text ?? "";
            return (
              <li key={question} className="lesson-part">
                <p>{situation}</p>
                {answer ? (
                  <p>
                    <small>You said</small> {answer}
                  </p>
                ) : (
                  <>
                    <div className="lesson-actions compass-options">
                      {options.map((option) => (
                        <button
                          key={option}
                          className="secondary"
                          aria-pressed={text === option}
                          onClick={() => words.write(question, "text", option)}
                        >
                          {option}
                        </button>
                      ))}
                    </div>
                    <textarea
                      aria-label={`Your answer to question ${i + 1}`}
                      placeholder="Or write your own answer, and why"
                      maxLength={1500}
                      value={text}
                      onChange={(e) =>
                        words.write(question, "text", e.target.value)
                      }
                    />
                    <div className="lesson-actions">
                      <button
                        className="secondary"
                        disabled={!text.trim()}
                        aria-disabled={busy || !text.trim()}
                        aria-label={`Save the answer to question ${i + 1}`}
                        onClick={() =>
                          act({ type: "answer", id, question, text }, () =>
                            words.drop(question),
                          )
                        }
                      >
                        <Save />
                        Save the answer
                      </button>
                    </div>
                  </>
                )}
                <CompassFailed
                  failed={failed}
                  of={(r) => r.type === "answer" && r.question === question}
                />
              </li>
            );
          })}
        </ol>
      </div>
    </div>
  );
}
