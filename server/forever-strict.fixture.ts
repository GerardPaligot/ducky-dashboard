import { now, set } from "./forever.fixture.ts";

// What the engine asks for and the world does not have, so that nothing is answered by
// accident.
export const strict = <T>(name: string, has: object) =>
  new Proxy(has, {
    get(target, key) {
      if (key in target) return target[key as keyof typeof target];
      if (typeof key === "symbol" || ["then", "toJSON"].includes(key)) return;
      // The engine can take an error for a service that does not answer.
      const missing = `The world has no ${name}.${key}.`;
      set({ broken: [...now().broken, missing] });
      throw Error(missing);
    },
  }) as T;
