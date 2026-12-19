"use client";

import { useRouter } from "next/navigation";
import type { FormEvent } from "react";
import { Field } from "./ui/Field";

/** "Have a code from your tutor?" Goes to the join page, which says whether the code works. */
export function JoinCodeForm() {
  const router = useRouter();
  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const code = String(new FormData(event.currentTarget).get("code") ?? "")
      .toLowerCase()
      .replace(/[^a-z0-9]/g, "");
    if (code) router.push(`/join/${code}`);
  }
  return (
    <section className="card" aria-labelledby="join-heading">
      <h2 id="join-heading">Have a code from your tutor?</h2>
      <form className="row" onSubmit={onSubmit}>
        <Field label="Share code" name="code" required maxLength={40} autoComplete="off" />
        <button type="submit" className="btn">
          Open
        </button>
      </form>
    </section>
  );
}
