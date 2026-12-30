import { type LessonRule } from "../../shared/schema/lessons.ts";

// Why a rule is only a text, and which text goes away because of it.
export const Reasons = ({
  rule: { replaces, why },
}: {
  rule: Pick<Extract<LessonRule, { type: "add" }>, "replaces" | "why">;
}) => (
  <>
    {why && (
      <p>
        <small>Why only a text</small> {why}
      </p>
    )}
    {replaces && (
      <p>
        <small>It takes the place of</small> “{replaces.text}” in{" "}
        <code>{replaces.file}</code>
      </p>
    )}
  </>
);
