// An error that Ducky answers as it is. The message is for the user.
export class Refusal extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

// Thrown while no agent has received anything, so the request may be sent again.
// `temporary` when the same request can work later without a change.
export class NotStarted extends Refusal {
  readonly temporary: boolean;
  constructor(message = "", temporary = false) {
    super(409, message);
    this.temporary = temporary;
  }
}
