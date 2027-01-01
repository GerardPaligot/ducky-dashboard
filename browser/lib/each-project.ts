// Asks Ducky about one project after the other, at most three at once, so that each
// shows as soon as it answers.
const atOnce = 3;

let running = 0;
const waiting: (() => void)[] = [];

export async function inTurn<T>(ask: () => Promise<T>): Promise<T> {
  if (running >= atOnce)
    await new Promise<void>((resolve) => waiting.push(resolve));
  else running++;
  try {
    return await ask();
  } finally {
    // The one that waits takes this place.
    const next = waiting.shift();
    if (next) next();
    else running--;
  }
}
