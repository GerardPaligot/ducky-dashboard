import { ArrowUpRight } from "lucide-react";
import { guideAt } from "../lib/guide.ts";

// The chapter about safety in the guide.
export const SafetyLink = () => (
  <a
    href={guideAt("what-an-agent-can-do-on-this-mac")}
    target="_blank"
    rel="noreferrer"
  >
    What an agent can do on this Mac <ArrowUpRight />
  </a>
);
