// `setup.mjs` uses this file on an old Node too, so it imports nothing.

// The port of the server that runs, from the state of its service. The file of the service can
// already have the port of the next start. Undefined when the system does not say it.
export const runningPort = (state) =>
  state?.env && (state.env.DUCKY_PORT || "4179");
