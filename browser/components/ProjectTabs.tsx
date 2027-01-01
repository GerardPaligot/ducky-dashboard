import { useEffect, useLayoutEffect, useRef } from "react";
import { useDucky } from "../lib/ducky.ts";
import { type ProjectTab } from "../../shared/page-address.ts";

// The tabs of a project, on one line that a phone moves sideways.
export function ProjectTabs({
  tabs,
  chosen,
}: {
  tabs: { id: ProjectTab; name: string; count?: number }[];
  // The board is not in the list.
  chosen: ProjectTab;
}) {
  const { showTab } = useDucky();
  const bar = useRef<HTMLDivElement>(null);
  const last = useRef(chosen);
  const pressed = () =>
    bar.current?.querySelector<HTMLElement>("[aria-pressed=true]");
  useLayoutEffect(() => {
    const { current: line } = bar;
    if (!line) return;
    // It is also called once at the start.
    const sized = new ResizeObserver(() => {
      const tab = pressed();
      if (tab)
        line.scrollLeft =
          tab.offsetLeft - (line.clientWidth - tab.offsetWidth) / 2;
    });
    sized.observe(line);
    return () => sized.disconnect();
  }, [chosen]);
  // A link lower in the page can choose a tab, and goes with the tab that had it.
  useEffect(() => {
    const { current: line } = bar;
    if (!line || last.current === chosen) return;
    last.current = chosen;
    if (document.activeElement === document.body)
      (pressed() ?? line).focus({ preventScroll: true });
    const top = line.closest("main")!.getBoundingClientRect().top;
    if (line.getBoundingClientRect().top < top) line.scrollIntoView();
  }, [chosen]);
  return (
    <div className="project-tabs" ref={bar} tabIndex={-1}>
      {tabs.map(({ id, name, count }) => (
        <button
          key={id}
          onClick={() => showTab(id)}
          aria-pressed={chosen === id}
        >
          {name}
          {count !== undefined && <code>{count}</code>}
        </button>
      ))}
    </div>
  );
}
