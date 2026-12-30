// The part of a file that a request asks for with the header `Range`. Safari plays no video
// without it.

export type Range = { from: number; to: number };

// "whole" without a range that Ducky knows, and "wrong" for one outside the file. `to` is the
// last byte.
export function partOf(
  header: string | undefined,
  size: number,
): Range | "whole" | "wrong" {
  const found = /^bytes=(\d*)-(\d*)$/u.exec(header?.trim() ?? "");
  if (!found || (!found[1] && !found[2])) return "whole";
  const [, first, last] = found;
  // Only the last bytes.
  const from = first ? Number(first) : Math.max(size - Number(last), 0);
  const to = first && last ? Math.min(Number(last), size - 1) : size - 1;
  if (first && last && Number(last) < from) return "whole";
  return from <= to ? { from, to } : "wrong";
}
