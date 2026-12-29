// `setup.mjs` uses this file on an old Node too, so it imports nothing.

// The port of the server that runs, from what `launchctl print` says of its service. The file
// of the service can already have the port of the next start. Undefined when launchd does not
// say it.
export function runningPort(printed) {
  const [, variables] =
    /^\tenvironment = \{\n([^]*?)^\t\}/m.exec(printed || "") || [];
  if (variables === undefined) return undefined;
  const [, port] = /^\t\tDUCKY_PORT => (\d+)$/m.exec(variables) || [];
  return port || "4179";
}
