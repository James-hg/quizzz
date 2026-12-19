"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { ApiClientError, apiFetch, errorMessage } from "@/lib/client/api";
import type { SupportedFormat } from "@/lib/client/types";
import { Alert } from "./ui/Alert";

type Props = { courseId: string; formats: SupportedFormat[]; maxUploadBytes: number };

export function ImportUpload({ courseId, formats, maxUploadBytes }: Props) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [failedImportId, setFailedImportId] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  function unsupportedMessage(filename: string) {
    return `“${filename}” is not a supported file type. Supported formats: ${formats.map((f) => f.label).join(", ")}.`;
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setFailedImportId(null);
    const input = event.currentTarget.elements.namedItem("file") as HTMLInputElement | null;
    const file = input?.files?.[0];
    if (!file || file.size === 0) {
      setError("Choose a file to upload.");
      return;
    }
    const extension = file.name.includes(".") ? file.name.split(".").pop()!.toLowerCase() : "";
    if (!formats.some((f) => f.extension === extension)) {
      setError(unsupportedMessage(file.name));
      return;
    }
    const body = new FormData();
    body.set("file", file);
    body.set("kind", String(new FormData(event.currentTarget).get("kind") ?? "both"));
    setPending(true);
    try {
      const { import: draft } = await apiFetch<{ import: { id: string } }>(
        `/api/courses/${courseId}/imports`,
        { formData: body },
      );
      router.push(`/imports/${draft.id}`);
    } catch (e) {
      setError(
        e instanceof ApiClientError && e.code === "unsupported_format"
          ? unsupportedMessage(file.name)
          : errorMessage(e),
      );
      const importId = e instanceof ApiClientError ? e.details?.importId : undefined;
      if (typeof importId === "string") setFailedImportId(importId);
      setPending(false);
    }
  }

  const names = formats.map((f) => f.label).join(", ");
  const accept = formats.map((f) => `.${f.extension}`).join(",");
  const maxMb = Math.floor(maxUploadBytes / (1024 * 1024));

  return (
    <form className="form-grid" onSubmit={onSubmit}>
      {error ? (
        <Alert tone="error">
          {error}
          {failedImportId ? (
            <>
              {" "}
              <Link href={`/imports/${failedImportId}`}>See details</Link>
            </>
          ) : null}
        </Alert>
      ) : null}
      <div className="field">
        <label htmlFor="file">Document</label>
        <input
          id="file"
          name="file"
          type="file"
          accept={accept}
          required
          aria-describedby="file-hint"
        />
        <p className="hint" id="file-hint">
          Supported: {names}. Up to {maxMb} MB. Questions are detected automatically and you review
          them before anything is saved.
        </p>
      </div>
      <fieldset className="stack-sm">
        <legend className="small">What is in this file?</legend>
        <label className="row" style={{ alignItems: "flex-start", flexWrap: "nowrap" }}>
          <input type="radio" name="kind" value="both" defaultChecked />
          <span>Questions and study material</span>
        </label>
        <label className="row" style={{ alignItems: "flex-start", flexWrap: "nowrap" }}>
          <input type="radio" name="kind" value="material" />
          <span>Study material only (notes, slides, code): no questions are drafted</span>
        </label>
        <p className="hint">
          Either way the text is saved so questions can cite it. Code files are always study
          material.
        </p>
      </fieldset>
      <div>
        <button type="submit" className="btn btn-primary" disabled={pending}>
          {pending ? "Uploading and reading…" : "Upload and review"}
        </button>
      </div>
    </form>
  );
}
