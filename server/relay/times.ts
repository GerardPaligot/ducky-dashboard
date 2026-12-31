// In milliseconds. Only the tests change them.
export const usualTimes = {
  // For one try to connect.
  attempt: 5_000,
  // Between two heartbeats, or two pings.
  beat: 5_000,
  look: 1_000,
  // Without a word of the other side.
  silent: 10_000,
  // For a call until its key is checked.
  check: 10_000,
  // For the other side to end after the last message.
  goodbye: 5_000,
  // Between two notes of a computer that stays.
  noted: 600_000,
  link: 600_000,
  // Between two tries. The last one repeats.
  waits: [1_000, 2_000, 4_000, 8_000],
};

export type Times = typeof usualTimes;

// Tells when nothing was heard for too long. It takes two looks in a row, because after a
// sleep the first one comes before the messages that wait.
export function listenFor({ silent }: Pick<Times, "silent">) {
  let heardAt = Date.now();
  let missed = 0;
  return {
    heard() {
      heardAt = Date.now();
      missed = 0;
    },
    isLost() {
      missed = Date.now() - heardAt > silent ? missed + 1 : 0;
      return missed >= 2;
    },
  };
}
