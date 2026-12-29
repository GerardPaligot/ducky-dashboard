import { z } from "zod";
import { oneLineOf } from "./basics.ts";

// How somebody proves that something is so. It does not say what it is about.

const line = oneLineOf(300);

// `run` is a command, and `steps` the steps in the product. `code` is the input and the path
// in the code, for who may only read.
export const proofWay = z.enum(["run", "steps", "code"]);

export type ProofWay = z.infer<typeof proofWay>;

export const proof = z.object({
  way: proofWay,
  how: line,
  // What the command printed, what happened, or the wrong result.
  result: line,
});

export type Proof = z.infer<typeof proof>;
