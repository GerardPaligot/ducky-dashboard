import { type Action } from "../confirmations.ts";
import { check, message, resume, retry, stop } from "./follow.ts";
import { start } from "./start.ts";

// Every action of the command, each in the file of its part.
export const actions: Action[] = [start, message, stop, resume, retry, check];
