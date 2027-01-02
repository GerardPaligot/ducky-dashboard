// The addresses of the service that the page still calls by themselves. A browser reaches no
// other one. The list only gets shorter: see `one-door.quick.test.ts`.
import { matchPath } from "../../shared/paths.ts";
import { type Find } from "./serve.ts";

export const direct: string[] = [];

export const findDirect: Find = ({ method, url }) => {
  const isKnown = direct.some((one) => {
    const [known, path] = one.split(" ");
    return known === method && matchPath(path, url.pathname);
  });
  return isKnown ? { path: url.pathname + url.search } : undefined;
};
