// What the owner chose or wrote in a form, so that Try again shows it once more.
import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type SetStateAction,
} from "react";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { stored } from "./connection.ts";
import { isStarted } from "./launch.ts";

// The form around a part of the page. Without one, nothing is kept.
export const FormContext = createContext<string | undefined>(undefined);

// Its name, for the action that sends it.
export const useForm = () => useContext(FormContext);

// By form, then by name.
const kept = new Map<string, Map<string, unknown>>();
// What puts the parts of a form on screen back to how they began.
const mounted = new Map<string, Set<() => void>>();

const prefixOf = (form: string) => stored("form." + form + ".");

// The names of the IDs of requests.
const idNames = ["requestId", "designId", "id"];

function read(form: string, name: string): { value: unknown } | undefined {
  const values = kept.get(form);
  if (values?.has(name)) return { value: values.get(name) };
  const text = sessionStorage.getItem(prefixOf(form) + name);
  return text === null ? undefined : { value: JSON.parse(text) };
}

function write(form: string, name: string, value: unknown, text: boolean) {
  const values = kept.get(form) ?? new Map<string, unknown>();
  kept.set(form, values.set(name, value));
  if (text)
    sessionStorage.setItem(prefixOf(form) + name, JSON.stringify(value));
}

// Forgets a form: it was sent, or the owner closed it.
export function dropForm(form: string) {
  kept.delete(form);
  const prefix = prefixOf(form);
  for (const name of Object.keys(sessionStorage))
    if (name.startsWith(prefix)) sessionStorage.removeItem(name);
  mounted.get(form)?.forEach((reset) => reset());
}

// The owner closes it. Only its ID can tell what happened to one that is not confirmed, so
// that one stays.
export function closeForm(form: string, isUnsure: boolean) {
  if (!isUnsure) dropForm(form);
}

// When a form opens. A start that already happened, such as before a reload, is over. Ducky
// refuses the ID of one that failed for ever, so it gets a new one, except when only this ID
// can still tell what happened. One that still runs keeps it, so that nothing starts twice.
export function openForm(
  form: string,
  { assignments = [], chats = [], plans }: Snapshot,
  isUnsure: boolean,
) {
  for (const name of idNames) {
    const id = read(form, name)?.value;
    if (!id) continue;
    const start = assignments.find((a) => a.requestId === id);
    if (
      (start && isStarted(start)) ||
      plans?.list.some((p) => p.id === id) ||
      chats.some((c) => c.id === id)
    )
      return dropForm(form);
    if (start && start.status !== "pending" && !isUnsure)
      write(form, name, crypto.randomUUID(), true);
  }
}

const first = <T>(initial: T | (() => T)) =>
  typeof initial === "function" ? (initial as () => T)() : initial;

// As `useState`, except that the form around it keeps the value. With `text`, a reload of
// the page keeps it too, only in this tab. `once` also keeps what it began with, such as an
// ID. A part that several forms use can have no name, and then nothing is kept.
export function useKept<T>(
  name: string | undefined,
  initial: T | (() => T),
  { once = false, text = false } = {},
) {
  const around = useContext(FormContext);
  const form = name === undefined ? undefined : around;
  const [value, setValue] = useState<T>(() => {
    const known = form === undefined ? undefined : read(form, name!);
    if (known) return known.value as T;
    const next = first(initial);
    if (form !== undefined && (once || text)) write(form, name!, next, text);
    return next;
  });
  const now = useRef(value);
  const start = useRef(initial);
  start.current = initial;
  useEffect(() => {
    if (form === undefined) return;
    const reset = () => {
      now.current = first(start.current);
      setValue(() => now.current);
    };
    const all = mounted.get(form) ?? new Set();
    mounted.set(form, all.add(reset));
    return () => void all.delete(reset);
  }, [form]);
  function set(next: SetStateAction<T>) {
    now.current =
      typeof next === "function" ? (next as (old: T) => T)(now.current) : next;
    if (form !== undefined) write(form, name!, now.current, text);
    setValue(() => now.current);
  }
  return [value, set] as const;
}
