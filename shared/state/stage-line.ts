import { type LineId } from "../../browser/lib/navigation.ts";

export type Line = { id: LineId; result: string; tone?: string };

export const counted = (count: number, name: string) =>
  `${count} ${name}${count === 1 ? "" : "s"}`;

export const joined = (parts: (string | false | undefined)[]) =>
  [...new Set(parts.filter((p) => !!p))].join(" · ");

export type Said = Omit<Line, "id"> | undefined;
