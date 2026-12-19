"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { apiFetch, errorMessage } from "@/lib/client/api";
import { Alert } from "./ui/Alert";

type Course = { id: string; title: string };

/** Choose where a shared set goes (a new course or one of yours), then add your copy. */
export function JoinSharedSet({ code, courses }: { code: string; courses: Course[] }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    const target = String(new FormData(event.currentTarget).get("target") ?? "new");
    setPending(true);
    try {
      const result = await apiFetch<{ courseId: string; questionSetId: string }>(
        `/api/shared/${encodeURIComponent(code)}/join`,
        { method: "POST", body: target === "new" ? { newCourse: true } : { courseId: target } },
      );
      router.push(`/courses/${result.courseId}`);
      router.refresh();
    } catch (e) {
      setError(errorMessage(e));
      setPending(false);
    }
  }

  return (
    <form className="form-grid" onSubmit={onSubmit}>
      {error ? <Alert tone="error">{error}</Alert> : null}
      <fieldset>
        <legend>Add it to</legend>
        <label className="row">
          <input type="radio" name="target" value="new" defaultChecked /> A new course
        </label>
        {courses.map((c) => (
          <label key={c.id} className="row">
            <input type="radio" name="target" value={c.id} /> {c.title}
          </label>
        ))}
      </fieldset>
      <button type="submit" className="btn btn-primary" disabled={pending}>
        {pending ? "Adding…" : "Add my copy"}
      </button>
    </form>
  );
}
