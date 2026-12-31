import type { Service } from "../contract.ts";

export const orca: Service = {
  folder: "orca",
  name: "Orca",
  command: "orca",
  access: "Check the local Orca app and CLI.",
  runs: (command) => command === "orca",
  tool: true,
  agents: {
    id: "orca",
    listsCheckout: true,
    opensFiles: true,
    activeAccount: true,
    onlyChats: true,
    launchFromBranch: true,
    paired: true,
  },
};
