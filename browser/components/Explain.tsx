import { Popover } from "@base-ui/react/popover";
import { ArrowUpRight, Info } from "lucide-react";
import { type ReactElement, type ReactNode } from "react";
import {
  explanations,
  type Explanation,
  type ExplanationId,
} from "../lib/explanations.ts";
import { guideAt } from "../lib/guide.ts";

// Something short over the page. It opens with the mouse, the keyboard and a tap, and
// closes with Escape.
export const Over = ({
  button,
  hover,
  children,
}: {
  button: ReactElement;
  hover?: boolean;
  children: ReactNode;
}) => (
  // It can be in a line, which a click in it must not open.
  <span className="over-place" onClick={(e) => e.stopPropagation()}>
    <Popover.Root>
      <Popover.Trigger render={button} openOnHover={hover} delay={150} />
      <Popover.Portal>
        <Popover.Positioner
          className="over-page"
          align="start"
          sideOffset={6}
          collisionPadding={12}
        >
          <Popover.Popup className="over-text">{children}</Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  </span>
);

// The icon beside a name that explains it.
export function Explain({
  of,
  on,
  children,
}: {
  of: ExplanationId;
  // The computer of the work, when it is not this Mac.
  on?: string;
  // What the owner can do about it.
  children?: ReactNode;
}) {
  const { chapter, name, text }: Explanation = explanations[of];
  return (
    <Over
      hover
      button={
        <button type="button" className="explain" aria-label={"About " + name}>
          <Info />
        </button>
      }
    >
      <Popover.Description>
        {on ? text.replace("on this Mac", "on " + on) : text}
      </Popover.Description>
      {chapter && (
        <a href={guideAt(chapter)} target="_blank" rel="noreferrer">
          Read the guide <ArrowUpRight />
        </a>
      )}
      {children}
    </Over>
  );
}
