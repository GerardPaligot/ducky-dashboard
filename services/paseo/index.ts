import type { Service } from "../contract.ts";

export const paseo: Service = {
  folder: "paseo",
  name: "Paseo",
  command: "paseo",
  access: "Check the local Paseo daemon and CLI.",
  runs: (command) => command === "paseo",
  tool: true,
  agents: {
    id: "paseo",
    first: true,
    uniqueNames: true,
    removesSubmodules: true,
    // It opens the agent from any device.
    link: "paseo://h/",
    caller: { id: "PASEO_AGENT_ID", sign: "PASEO_AGENT_CWD" },
  },
};
