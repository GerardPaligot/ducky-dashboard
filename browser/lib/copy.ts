import { useMutation } from "@tanstack/react-query";
import { useDucky } from "./ducky.ts";

// Puts a text on the clipboard, and says what was copied.
export function useCopy(done: string) {
  const { notify, report } = useDucky();
  const { mutate } = useMutation({
    mutationFn: (text: string) => navigator.clipboard.writeText(text),
    onSuccess: () => report(done),
    onError: () => notify("This browser did not allow the copy.", true),
  });
  return (text: string) => mutate(text);
}
