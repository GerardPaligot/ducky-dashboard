import { UnknownFormat } from "./reader.ts";

// Reads the numbered fields of a protobuf message. Without its definition, nothing says what a
// field is, so each question says what it expects, and another type is an unknown format.

type Value = bigint | Buffer | "fixed";

export type Fields = Map<number, Value[]>;

function varint(bytes: Buffer, at: number): [value: bigint, next: number] {
  let value = 0n;
  // 64 bits, in parts of 7.
  for (let i = 0; i < 10; i++) {
    const byte = bytes[at + i];
    if (byte === undefined) break;
    value |= BigInt(byte & 0x7f) << BigInt(7 * i);
    if (byte < 0x80) return [value, at + i + 1];
  }
  throw new UnknownFormat();
}

export function fieldsOf(bytes: Buffer): Fields {
  const fields: Fields = new Map();
  let at = 0;
  while (at < bytes.length) {
    const [key, start] = varint(bytes, at);
    const field = Number(key >> 3n);
    const type = Number(key & 7n);
    let value: Value = "fixed";
    if (type === 0) [value, at] = varint(bytes, start);
    else if (type === 1) at = start + 8;
    else if (type === 5) at = start + 4;
    else if (type === 2) {
      const [size, from] = varint(bytes, start);
      at = from + Number(size);
      value = bytes.subarray(from, at);
    } else throw new UnknownFormat();
    if (!field || at > bytes.length) throw new UnknownFormat();
    const known = fields.get(field);
    if (known) known.push(value);
    else fields.set(field, [value]);
  }
  return fields;
}

const bytesIn = (value: Value) => {
  if (!Buffer.isBuffer(value)) throw new UnknownFormat();
  return value;
};

// 0 when it is absent, as protobuf writes no 0.
export function numberIn(fields: Fields, field: number): number {
  const value = fields.get(field)?.at(-1) ?? 0n;
  if (typeof value !== "bigint" || value > Number.MAX_SAFE_INTEGER)
    throw new UnknownFormat();
  return Number(value);
}

export function textIn(fields: Fields, field: number): string {
  const value = fields.get(field)?.at(-1);
  if (value === undefined) return "";
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytesIn(value));
  } catch {
    throw new UnknownFormat();
  }
}

export const messagesIn = (fields: Fields, field: number): Fields[] =>
  (fields.get(field) ?? []).map((value) => fieldsOf(bytesIn(value)));

export const messageIn = (fields: Fields, field: number): Fields | undefined =>
  messagesIn(fields, field).at(-1);
