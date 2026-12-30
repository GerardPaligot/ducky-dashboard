// Ends this script when the npm or the check that started it was killed, because it would
// then work for nobody. A script that was started without npm goes on.
const scripts = ["check", "test", "proof"];

function gone(pid) {
  try {
    process.kill(pid, 0);
    return false;
  } catch (error) {
    return error.code === "ESRCH";
  }
}

export function endWithStarter() {
  const byNpm = scripts.includes(process.env.npm_lifecycle_event);
  const parent = process.ppid;
  const check = Number(process.env.DUCKY_CHECK);
  const timer = setInterval(() => {
    if (!(byNpm && process.ppid !== parent) && !(check && gone(check))) return;
    clearInterval(timer);
    // The usual handlers stop everything.
    process.kill(process.pid, "SIGTERM");
  }, 1000);
  timer.unref();
}
