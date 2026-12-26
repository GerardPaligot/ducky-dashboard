import { Markdown } from "./Markdown.tsx";

// The text of a file that an agent wrote.
export const Text = ({ children }: { children: string }) => (
  <div className="answer design-text">
    <Markdown text={children} />
  </div>
);

export const Folded = ({ title, text }: { title: string; text: string }) => (
  <details>
    <summary>{title}</summary>
    <Text>{text}</Text>
  </details>
);
