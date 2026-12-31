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

export const isAway = (error: unknown): error is ComputerAway =>
  error instanceof ComputerAway;
