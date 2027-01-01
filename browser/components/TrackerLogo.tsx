import { ListChecks } from "lucide-react";
import { tasksIn } from "../../services/index.ts";
import { type Tracker } from "../../shared/tasks.ts";
import { Letter } from "./Letter.tsx";

// The marks of the trackers, with the color of the text.
// GitHub: github.com/primer/octicons, MIT License, (c) GitHub Inc.
export const TrackerLogo = ({ tracker }: { tracker: Tracker }) =>
  tracker === "github" ? (
    <svg viewBox="0 0 16 16" fill="currentColor" aria-hidden>
      <path d="M8 0c4.42 0 8 3.58 8 8a8.013 8.013 0 0 1-5.45 7.59c-.4.08-.55-.17-.55-.38 0-.27.01-1.13.01-2.2 0-.75-.25-1.23-.54-1.48 1.78-.2 3.65-.88 3.65-3.95 0-.88-.31-1.59-.82-2.15.08-.2.36-1.02-.08-2.12 0 0-.67-.22-2.2.82-.64-.18-1.32-.27-2-.27-.68 0-1.36.09-2 .27-1.53-1.03-2.2-.82-2.2-.82-.44 1.1-.16 1.92-.08 2.12-.51.56-.82 1.28-.82 2.15 0 3.06 1.86 3.75 3.64 3.95-.23.2-.44.55-.51 1.07-.46.21-1.61.55-2.33-.66-.15-.24-.6-.83-1.23-.82-.67.01-.27.38.01.53.34.19.73.9.82 1.13.16.45.68 1.31 2.69.94 0 .67.01 1.3.01 1.49 0 .21-.15.45-.55.38A7.995 7.995 0 0 1 0 8c0-4.42 3.58-8 8-8Z" />
    </svg>
  ) : tracker === "asana" ? (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden>
      <circle cx="12" cy="6.1" r="5.2" />
      <circle cx="5.2" cy="17.9" r="5.2" />
      <circle cx="18.8" cy="17.9" r="5.2" />
    </svg>
  ) : tasksIn({ tracker }).commands ? (
    <ListChecks aria-hidden />
  ) : (
    <Letter of={tasksIn({ tracker }).label} />
  );
