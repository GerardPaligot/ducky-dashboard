// The lines of the screen of a task, by their name in its address.
export const lineIds = [
  "design",
  "decisions",
  "proof",
  "reports",
  "comments",
  "screens",
  "steps",
  "plan",
  "agents",
  "pulls",
  "overlaps",
  "tasks",
  "costs",
  "history",
] as const;

export type LineId = (typeof lineIds)[number];

export type Line = { id: LineId; result: string; tone?: string };

export const counted = (count: number, name: string) =>
  `${count} ${name}${count === 1 ? "" : "s"}`;

export const joined = (parts: (string | false | undefined)[]) =>
  [...new Set(parts.filter((p) => !!p))].join(" · ");

export type Said = Omit<Line, "id"> | undefined;
