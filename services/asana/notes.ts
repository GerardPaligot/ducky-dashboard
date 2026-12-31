import { criteriaOf } from "../../shared/criteria.ts";

const entities: Record<string, string> = {
  ...{ amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " },
};

// The description of a task as Markdown, only as far as its criteria need it. Asana gives
// it as HTML, where a title is a heading or a bold line.
export function toMarkdown(html: string) {
  let depth = 0;
  return html
    .replace(/<(\/?)([a-z][a-z0-9]*)\b[^>]*>/gi, (_, end: string, name) => {
      switch (name.toLowerCase()) {
        case "h1":
          return end ? "\n" : "\n# ";
        case "h2":
          return end ? "\n" : "\n## ";
        case "strong":
        case "b":
          return "**";
        case "ul":
        case "ol":
          depth += end ? -1 : 1;
          return "\n";
        case "li":
          return end ? "\n" : `\n${"  ".repeat(Math.max(depth - 1, 0))}- `;
        case "br":
          return "\n";
        default:
          return "";
      }
    })
    .replace(/&(#\d+|#x[0-9a-f]+|[a-z]+);/gi, (whole, name: string) => {
      if (!name.startsWith("#")) return entities[name.toLowerCase()] ?? whole;
      const code = /^#x/i.test(name)
        ? parseInt(name.slice(2), 16)
        : Number(name.slice(1));
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    });
}

export const criteriaIn = ({
  html_notes,
  notes,
}: {
  html_notes?: string | null;
  notes?: string | null;
}) => criteriaOf(html_notes ? toMarkdown(html_notes) : (notes ?? ""));
