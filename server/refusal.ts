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

// Nothing was done, and only a click on the page can go on, because somebody from outside wrote
// a text of it. The link opens the page there, without the address of Ducky.
export class FromOutside extends Refusal {
  readonly link: string;
  constructor(message: string, link: string) {
    super(409, message);
    this.link = link;
  }
}
