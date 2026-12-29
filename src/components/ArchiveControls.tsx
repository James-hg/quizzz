"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { apiFetch, errorMessage } from "@/lib/client/api";
import { Alert } from "./ui/Alert";
import { ConfirmWithWarning } from "./ui/ConfirmWithWarning";

export type ArchiveTarget = { kind: "course" | "set"; id: string };

const urlOf = ({ kind, id }: ArchiveTarget) =>
  `/api/${kind === "course" ? "courses" : "question-sets"}/${id}/archive`;

function useArchiving(target: ArchiveTarget) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  async function send(method: "POST" | "DELETE") {
    setError(null);
    setPending(true);
    try {
      await apiFetch(urlOf(target), { method });
      router.refresh();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setPending(false);
    }
  }
  return { error, pending, send };
}

const SHARED_WARNING =
  "This set is shared: its link stops taking new students until you restore it. ";

const WARNINGS = {
  course:
    "The course and its sets leave your home page and Today, start no new sessions, and their " +
    "share links stop taking new students. Your answers and progress are kept, and you can " +
    "restore it from Archived.",
  set:
    "The set leaves your lists, Today and new sessions, and its share link stops taking new " +
    "students. Students keep the copies they already have. Your answers and progress are kept, " +
    "and you can restore it from Archived.",
};

/** `shared`: the set has a live share link, which the warning says first. */
export function ArchiveButton({ target, shared }: { target: ArchiveTarget; shared?: boolean }) {
  const { error, pending, send } = useArchiving(target);
  return (
    <div className="stack-sm">
      {error ? <Alert tone="error">{error}</Alert> : null}
      <div>
        <ConfirmWithWarning
          label={target.kind === "course" ? "Archive course" : "Archive question set"}
          warning={(shared ? SHARED_WARNING : "") + WARNINGS[target.kind]}
          confirmLabel="Yes, archive"
          onConfirm={() => send("POST")}
          disabled={pending}
        />
      </div>
    </div>
  );
}

/** `name` tells apart several restore buttons on one page. */
export function RestoreButton({ target, name }: { target: ArchiveTarget; name: string }) {
  const { error, pending, send } = useArchiving(target);
  return (
    <>
      {error ? <Alert tone="error">{error}</Alert> : null}
      <button
        type="button"
        className="btn btn-small"
        disabled={pending}
        aria-label={`Restore ${name}`}
        onClick={() => send("DELETE")}
      >
        {pending ? "Restoring…" : "Restore"}
      </button>
    </>
  );
}
