// The addresses that only a private network has. `scripts/private.mjs` refuses them in the code,
// and a setup file never has one.
const addresses =
  /(?<![\d.])(?:10(?:\.\d{1,3}){3}|172\.(?:1[6-9]|2\d|3[01])(?:\.\d{1,3}){2}|192\.168(?:\.\d{1,3}){2}|169\.254(?:\.\d{1,3}){2}|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])(?:\.\d{1,3}){2})(?![\d.]*\d)/;
const privateIPv6 =
  /(?<![\w:])(?:f[cd][\da-f]{2}|fe[89ab][\da-f])(?::[\da-f]{0,4}){2,7}(?![\w:])/i;

export const hasPrivateAddress = (text: string) =>
  addresses.test(text) || privateIPv6.test(text);
