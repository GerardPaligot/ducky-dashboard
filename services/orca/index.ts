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
    caller: {
      id: "ORCA_AGENT_SESSION_ID",
      sign: "ORCA_STRUCTURED_SESSION",
      terminal: "ORCA_PANE_KEY",
    },
  },
};
