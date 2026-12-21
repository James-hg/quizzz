"use client";

import { useState } from "react";
import { apiFetch, errorMessage } from "@/lib/client/api";
import { Alert } from "./ui/Alert";

/** Download everything, or delete the account. */
export function AccountData({ canDelete }: { canDelete: boolean }) {
  const [password, setPassword] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  async function download() {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const res = await fetch("/api/me/export", { method: "POST", credentials: "same-origin" });
      if (!res.ok) throw new Error("The export could not be made. Try again.");
      const url = URL.createObjectURL(await res.blob());
      const link = document.createElement("a");
      link.href = url;
      link.download = "quizzz-export.zip";
      link.click();
      URL.revokeObjectURL(url);
      setMessage("Your export was downloaded.");
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    setBusy(true);
    setError(null);
    try {
      await apiFetch("/api/me", { method: "DELETE", body: { password } });
      // A full load, so nothing of the deleted account stays in memory.
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination
      window.location.assign("/sign-in");
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  }

  return (
    <section className="card stack" aria-labelledby="data-heading">
      <h2 id="data-heading">Your data</h2>
      {error ? <Alert>{error}</Alert> : null}
      <p className="small">
        The export is a ZIP with your courses, questions, answers and progress, and the files you
        uploaded. Passwords are not included.
      </p>
      <div>
        <button type="button" className="btn" disabled={busy} onClick={download}>
          Export my data
        </button>
      </div>
      <p role="status" className="small">
        {message}
      </p>
      {canDelete ? (
        <form
          className="stack-sm"
          onSubmit={(e) => {
            e.preventDefault();
            void remove();
          }}
        >
          <h3>Delete account</h3>
          <p className="small">
            This removes your account, courses, answers and files for good. It cannot be undone.
            Copies other people made of sets you shared stay with them.
          </p>
          <label className="field">
            <span>Your password</span>
            <input
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </label>
          <label className="row small">
            <input
              type="checkbox"
              checked={confirmed}
              onChange={(e) => setConfirmed(e.target.checked)}
            />
            <span>I understand that this cannot be undone.</span>
          </label>
          <div>
            <button type="submit" className="btn" disabled={busy || !confirmed || !password}>
              Delete my account
            </button>
          </div>
        </form>
      ) : (
        <p className="small muted">
          Sign-in is turned off on this server, so there is no account to delete.
        </p>
      )}
    </section>
  );
}
