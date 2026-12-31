import { type ComputerId } from "../../shared/places.ts";

// This computer does not answer. It says nothing about what is there, so nobody may take it
// for "not there".
export class ComputerAway extends Error {
  readonly computer: ComputerId;
  constructor(computer: ComputerId) {
    super("A computer does not answer.");
    this.computer = computer;
  }
}

// It is there, and its answer is late. That says nothing about what is there either, so only a
// text or a choice about waiting looks at the difference.
export class ComputerSlow extends ComputerAway {}

export const isSlow = (error: unknown): error is ComputerSlow =>
  error instanceof ComputerSlow;

export const isAway = (error: unknown): error is ComputerAway =>
  error instanceof ComputerAway;
