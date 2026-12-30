type Covers<All extends string, Given> = [Exclude<All, Given>] extends [never]
  ? unknown
  : {
      "A state is missing in this table. Read 'How to add a state' in .agents/docs/quality.md": Exclude<
        All,
        Given
      >;
    };

// A table with a line for each of `All`. One that is missing does not compile.
export const covers =
  <All extends string>() =>
  <const T extends Partial<Record<All, unknown>>>(
    table: T & Covers<All, keyof T>,
  ): T =>
    table;
