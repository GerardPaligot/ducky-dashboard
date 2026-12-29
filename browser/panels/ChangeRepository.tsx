import { Dialog } from "@base-ui/react/dialog";
import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import {
  repositoryName,
  type RepositoryRequest,
} from "../../shared/schema/updates.ts";
import { send } from "../lib/connection.ts";
import { useDucky } from "../lib/ducky.ts";
import { useGone } from "../lib/gone.ts";
import { type Popup } from "../lib/popup.ts";

function ChangeRepository() {
  const { close, update } = useDucky();
  const gone = useGone();
  const [name, setName] = useState(update.status?.repository ?? "");
  const wanted = name.trim();
  const valid = !wanted || repositoryName.safeParse(wanted).success;
  const request = useMutation({
    mutationFn: (value: RepositoryRequest) =>
      send("/api/update/repository", value),
    async onSuccess() {
      await update.refresh();
      if (!gone.current) close();
    },
  });
  return (
    <>
      <Dialog.Title>Change where the updates come from</Dialog.Title>
      <p>
        Ducky reads this repository first, and installs nothing before you
        confirm its first version.
      </p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (valid) request.mutate({ repository: wanted || null });
        }}
      >
        <label>
          Repository
          <input
            className="mb-1.5!"
            placeholder="owner/name"
            aria-invalid={!valid}
            aria-describedby="repository-hint"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              request.reset();
            }}
          />
        </label>
        <small id="repository-hint" className="muted mb-4 block">
          Enter it as owner/name. Leave it empty for the default one.
        </small>
        <button
          className="primary"
          disabled={!valid || request.isPending}
          type="submit"
        >
          {request.isPending ? "Reading…" : "Change repository"}
        </button>
      </form>
      {request.isError && (
        <p className="failed" role="alert">
          {request.error.message}
        </p>
      )}
    </>
  );
}

export const repository: Popup<object> = { Content: ChangeRepository };
