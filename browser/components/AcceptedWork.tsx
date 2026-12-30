import { type Draft } from "./AgentActions.tsx";

// What the owner accepted, in the words of the form.
export const acceptedOf = (draft?: Draft) =>
  draft?.compass
    ? "principles and goals"
    : draft?.cleanup
      ? "cleanup"
      : "rules";

// What the agent of an accepted work does.
export const AcceptedWork = ({ draft }: { draft?: Draft }) =>
  draft?.lessons && (
    <p>
      The agent {draft.cleanup ? "does" : "writes"} only the {acceptedOf(draft)}{" "}
      that you accepted
      {draft.cleanup && draft.lessons.rules.length > 0 && ", with its rule"}. It
      opens one pull request, and nothing changes in the project before you
      merge it.
    </p>
  );

// Why some work can only start now.
export function OnlyNow({ draft }: { draft?: Draft }) {
  const { challenge, cleanup, lessons, repair } = draft ?? {};
  const names = [
    challenge && "A second opinion",
    repair && "A repair",
    lessons && (cleanup ? "A cleanup" : "The rules"),
  ].filter((name) => typeof name === "string");
  return names.map((name) => (
    <small key={name}>{name} cannot be planned for later.</small>
  ));
}
