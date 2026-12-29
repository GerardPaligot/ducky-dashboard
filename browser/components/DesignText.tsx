import { type ReactNode } from "react";
import { partsOf } from "../../shared/designs.ts";
import { Markdown } from "./Markdown.tsx";

// The text of a file that an agent wrote.
export const Text = ({ children }: { children: string }) => (
  <div className="answer design-text">
    <Markdown text={children} />
  </div>
);

export const Folded = ({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) => (
  <details>
    <summary>{title}</summary>
    {children}
  </details>
);

// The part for who approves the design. The one for who builds it needs a click.
export function DesignText({ children }: { children: string }) {
  const { first, build } = partsOf(children);
  return (
    <>
      <Text>{first}</Text>
      {build && (
        <Folded title="Read the steps for the builder">
          {/* The title already says its heading. */}
          <Text>{build.slice(build.indexOf("\n") + 1)}</Text>
        </Folded>
      )}
    </>
  );
}
