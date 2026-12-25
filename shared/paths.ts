// Compares an address with the path of a route, such as "/api/projects/:id".
// Returns the parts that the path names, still encoded. ":id" is an ID that
// Ducky made. Another name accepts any text.
export function matchPath(path: string, address: string, id = /^[0-9a-f-]+$/) {
  const wanted = path.split("/");
  const given = address.split("/");
  if (wanted.length !== given.length) return;
  const params: Record<string, string> = {};
  for (const [i, part] of wanted.entries()) {
    if (!part.startsWith(":")) {
      if (part !== given[i]) return;
    } else if ((part === ":id" ? id : /./).test(given[i]))
      params[part.slice(1)] = given[i];
    else return;
  }
  return params;
}
