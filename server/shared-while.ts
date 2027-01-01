// The page checks the worktrees of several projects side by side, and each needs the list
// of all the agents.

// One read for all the checks that overlap. It is read again after a change, after a
// failure, and once no check runs any more.
export function sharedWhile<T>(read: () => Promise<T>, changes: () => number) {
  let running = 0;
  let held: { change: number; value: Promise<T> } | undefined;
  const shared = () => {
    if (held?.change === changes()) return held.value;
    const value = read();
    held = { change: changes(), value };
    value.catch(() => {
      if (held?.value === value) held = undefined;
    });
    return value;
  };
  return async <R>(check: (shared: () => Promise<T>) => Promise<R>) => {
    running++;
    try {
      return await check(shared);
    } finally {
      if (!--running) held = undefined;
    }
  };
}
