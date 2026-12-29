import { codeOf } from "../../services/index.ts";

// Where Ducky itself is, whatever its projects use.
export const home = "GerardPaligot/ducky-dashboard";

// A chapter of the user guide.
export const guideAt = (chapter: string) =>
  `${codeOf(home).fileUrl(home, "docs/guide.md")}#${chapter}`;
