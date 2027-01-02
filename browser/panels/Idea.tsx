import { useState } from "react";
import { ideaLimit } from "../../shared/ideas.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { ToAssistant } from "../components/ToAssistant.tsx";
import { stored } from "../lib/connection.ts";
import { type Popup } from "../lib/popup.ts";
import { withProject } from "./Chat.tsx";

type Props = { project: DuckyProject };

// This tab of the browser keeps the words until an agent has them.
function useWords({ id }: DuckyProject) {
  const name = stored("idea." + id);
  const [words, setWords] = useState(() => sessionStorage.getItem(name) ?? "");
  return {
    words,
    write(text: string) {
      setWords(text);
      sessionStorage.setItem(name, text);
    },
    forget: () => sessionStorage.removeItem(name),
  };
}

// Gives an idea to an Assistant of the project, in its conversation or in a new one.
function NewIdea({ project }: Props) {
  const { forget, words, write } = useWords(project);
  return (
    <ToAssistant
      project={project}
      about={{
        title: "New task from an idea",
        field: (
          <label>
            Your idea
            <textarea
              data-first
              placeholder="A few words are enough…"
              value={words}
              maxLength={ideaLimit}
              onChange={(e) => write(e.target.value)}
            />
          </label>
        ),
        words: { idea: words },
        missing: words.trim()
          ? undefined
          : "Write your idea to preview the prompt.",
        again: { kind: "idea", project },
        sendName: "Send idea",
        arrived: () => forget(),
      }}
    />
  );
}

export const idea: Popup<Props> = {
  form: ({ project }) => "idea:" + project.id,
  renew: withProject,
  className: "project-form launch-form",
  Content: NewIdea,
};
