"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { apiFetch, errorMessage } from "@/lib/client/api";
import type { ImportView } from "@/lib/client/types";
import { Alert } from "./ui/Alert";
import { ConfirmWithWarning } from "./ui/ConfirmWithWarning";

/**
 * Removing what was uploaded: the whole import while it was never published, afterwards only the
 * file and its passages, so the questions made from it stay.
 */
export function ImportFileActions({
  draft,
  onRemoved,
}: {
  draft: ImportView;
  onRemoved: (next: ImportView) => void;
}) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const published = draft.status === "published";

  async function run(action: () => Promise<void>) {
    setError(null);
    try {
      await action();
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  const remove = () =>
    run(async () => {
      await apiFetch(`/api/imports/${draft.id}`, { method: "DELETE" });
      router.push(`/courses/${draft.courseId}`);
      router.refresh();
    });
  const removeFile = () =>
    run(async () => {
      const { import: next } = await apiFetch<{ import: ImportView }>(
        `/api/imports/${draft.id}/file`,
        { method: "DELETE" },
      );
      onRemoved(next);
    });

  if (published && draft.source?.fileRemovedAt) {
    return (
      <p className="small muted" role="status">
        The uploaded file was removed. Its source passages no longer open.
      </p>
    );
  }

  return (
    <div className="stack-sm">
      {error ? <Alert tone="error">{error}</Alert> : null}
      <div>
        {published ? (
          <ConfirmWithWarning
            label="Remove the uploaded file"
            warning={
              "The questions stay, but their source passages will no longer open. This cannot " +
              "be undone."
            }
            confirmLabel="Yes, remove the file"
            onConfirm={removeFile}
            danger
          />
        ) : (
          <ConfirmWithWarning
            label="Delete this import"
            warning={
              "The uploaded file and everything read from it are deleted. This cannot be undone."
            }
            confirmLabel="Yes, delete it"
            onConfirm={remove}
            danger
          />
        )}
      </div>
    </div>
  );
}
