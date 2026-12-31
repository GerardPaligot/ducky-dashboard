// The success criteria of a task, from its text. Each service gives it as Markdown.

const point = /^(\s*)(?:[-*•]|\d+[.)])\s+(?:\[[ xX]\]\s+)?(\S.*)$/;

// The words of a heading, without the signs at its end. Somebody else can have written this
// line, so no pattern here may try one long line again from each of its places.
function headingOf(line: string) {
  if (!/^#{1,6}\s/.test(line)) return;
  let end = line.length;
  while (line[end - 1] === "#") end--;
  return line.slice(depth(line), end).trim();
}

// What makes a line a heading, and what ends the part under it.
const styles = [
  {
    heading: headingOf,
    // One with more signs is inside of this part.
    ends: (line: string, own: string) =>
      /^#{1,6}\s/.test(line) && depth(line) <= depth(own),
  },
  {
    heading: (line: string) => /^\*\*(.+)\*\*:?$/.exec(line)?.[1],
    ends: (line: string) =>
      /^\*\*[^*]+\*\*:?$/.test(line) || headingOf(line) !== undefined,
  },
];

const depth = (line: string) => line.search(/[^#]/);

const isTitle = (words: string) =>
  /^success criteria$/i.test(words.replace(/[*_]|:\s*$/g, "").trim());

// The numbered criteria: the first one of the list is 1. Undefined without a list that
// Ducky can read.
export function criteriaOf(text = ""): string[] | undefined {
  const lines = text.split(/\r\n|[\n\r\u2028\u2029]/u);
  const styleOf = (line: string) =>
    styles.find(({ heading }) => isTitle(heading(line.trim()) ?? ""));
  const start = lines.findIndex(styleOf);
  if (start < 0) return;
  const own = lines[start].trim();
  const { ends } = styleOf(own)!;
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => ends(line.trim(), own));
  const part = end < 0 ? rest : rest.slice(0, end);
  const indentOf = (indent: string) => indent.replaceAll("\t", "    ").length;
  const least = Math.min(
    ...part.flatMap((line) => {
      const found = line.match(point);
      return found ? [indentOf(found[1])] : [];
    }),
  );
  const found: string[] = [];
  // Whether a line without a sign can still belong to the point above it.
  let open = false;
  for (const line of part) {
    const [, indent, words] = line.match(point) ?? [];
    if (words !== undefined && indentOf(indent) === least) {
      found.push(words.trim());
      open = true;
    } else if (words !== undefined || (open && /^\s+\S/.test(line)))
      found.push(`${found.pop()} ${(words ?? line).trim()}`);
    else open = false;
  }
  return found.length ? found : undefined;
}
