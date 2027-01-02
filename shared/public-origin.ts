// The address of the paired devices, which the service and the dashboard both get.
export const isPublicOrigin = (text: string) =>
  text.startsWith("https://") &&
  URL.canParse(text) &&
  new URL(text).origin === text;

export const wrongOrigin =
  "DUCKY_PUBLIC_ORIGIN must look like https://ducky.example.com, without a path.";
