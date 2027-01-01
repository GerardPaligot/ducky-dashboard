import { type z } from "zod";

// A record that a caller changed would be wrong for all the others.
export function freeze<T>(value: T): T {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
}

// Keeps each parsed record while its text is the same. The history is long and rarely
// changes, so reading it again each time would take most of a refresh.
export function createParsed<T>(schema: z.ZodType<T>) {
  const kept = new Map<string, { text: unknown; value: T }>();
  return (id: unknown, text: unknown): T => {
    const known = kept.get(String(id));
    if (known && known.text === text) return known.value;
    const value = freeze(schema.parse(JSON.parse(String(text))));
    kept.set(String(id), { text, value });
    return value;
  };
}

// The records of the rows of a query. Each row has its `id`, and the text of its record in
// `record`. Without one, its columns are the record.
export function createRows<T>(schema: z.ZodType<T>) {
  const parsed = createParsed(schema);
  return (rows: Record<string, unknown>[]): T[] =>
    rows.map((row) => parsed(row.id, row.record ?? JSON.stringify(row)));
}
