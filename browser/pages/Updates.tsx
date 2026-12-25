import { Download } from "lucide-react";
import { Version } from "../components/Version.tsx";
import { updateLabel } from "../lib/update.ts";
import { type View } from "../lib/view.ts";

export const updates: View<"Updates"> = {
  name: "Updates",
  icon: Download,
  mark: updateLabel,
  hasAddress: true,
  noRun: true,
  Content: Version,
};
