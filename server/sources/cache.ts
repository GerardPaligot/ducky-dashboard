// Long enough to share one failure between open tabs, short enough for the next refresh to retry.
const failureSeconds = 15;

export type Cached<T> = { value: Promise<T>; expires: number };

// `partial` marks an answer that lacks something a later read could find.
export function remember<T>(
  value: Promise<T>,
  seconds: number,
  partial: (value: T) => boolean = () => false,
) {
  const entry: Cached<T> = { value, expires: Date.now() + seconds * 1000 };
  const retry = () => {
    entry.expires = Math.min(entry.expires, Date.now() + failureSeconds * 1000);
  };
  value.then((v) => partial(v) && retry(), retry);
  return entry;
}

export function cached<T>(
  load: () => Promise<T>,
  seconds: number,
  partial?: (value: T) => boolean,
) {
  let entry: Cached<T> | undefined;
  return () => {
    if (!entry || Date.now() >= entry.expires)
      entry = remember(load(), seconds, partial);
    return entry.value;
  };
}

export function byKey<T>(
  load: (key: string) => Promise<T>,
  seconds: number,
  partial?: (value: T) => boolean,
) {
  const entries = new Map<string, () => Promise<T>>();
  return (key: string) => {
    let get = entries.get(key);
    if (!get) {
      if (entries.size >= 32) entries.delete(entries.keys().next().value!);
      get = cached(() => load(key), seconds, partial);
      entries.set(key, get);
    }
    return get();
  };
}
