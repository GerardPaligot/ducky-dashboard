// Runs the dashboard for a service that has none installed beside it.
import { fork } from "node:child_process";
import { fileURLToPath } from "node:url";

const between = 5000;

// A child that ends with this process. One that stops starts again.
export function runDashboard({
  entry = fileURLToPath(
    new URL("../command/dashboard/index.ts", import.meta.url),
  ),
  note,
  socket,
}: {
  entry?: string;
  note: (line: string) => void;
  socket: string;
}) {
  let over = false;
  let timer: NodeJS.Timeout | undefined;
  let child = start();

  function start() {
    const started = fork(entry, {
      env: { ...process.env, DUCKY_DASHBOARD_SOCKET: socket },
    });
    let ended = false;
    const end = () => {
      if (ended || over) return;
      ended = true;
      note("The dashboard stopped, and starts again.");
      timer = setTimeout(() => (child = start()), between);
    };
    started.on("error", end);
    started.on("exit", end);
    return started;
  }

  return {
    // Once it gave its ports back.
    async stop() {
      over = true;
      clearTimeout(timer);
      if (child.exitCode !== null || child.signalCode !== null) return;
      const ended = new Promise((resolve) => child.once("exit", resolve));
      if (child.connected) child.disconnect();
      else child.kill();
      await ended;
    },
  };
}
