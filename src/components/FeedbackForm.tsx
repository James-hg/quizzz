"use client";

import { useRouter } from "next/navigation";
import { useRef, useState, type FormEvent } from "react";
import { apiFetch, errorMessage } from "@/lib/client/api";
import {
  FEEDBACK_KIND_LABELS,
  FEEDBACK_KINDS,
  FEEDBACK_MAX_LENGTH,
  type FeedbackKind,
} from "@/lib/schemas/feedback";
import { useUnsavedWarning } from "./editor/useUnsavedWarning";
import { Alert } from "./ui/Alert";

/** `from` is the page the student came from, with ids already replaced. */
export function FeedbackForm({ from }: { from: string | null }) {
  const router = useRouter();
  const [kind, setKind] = useState<FeedbackKind | null>(null);
  const [message, setMessage] = useState("");
  const [mayEmail, setMayEmail] = useState(false);
  const [includePage, setIncludePage] = useState(true);
  const [pending, setPending] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // One key for one message: trying the same one again cannot store it twice.
  const attempt = useRef<{ of: string; key: string } | null>(null);
  useUnsavedWarning(message.trim() !== "");

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setSent(false);
    if (!message.trim()) {
      setError("Write a message.");
      return;
    }
    const body = {
      kind,
      message,
      mayEmail,
      page: from && includePage ? from : undefined,
    };
    const of = JSON.stringify(body);
    if (attempt.current?.of !== of) attempt.current = { of, key: crypto.randomUUID() };
    setPending(true);
    try {
      await apiFetch("/api/feedback", { body: { ...body, clientKey: attempt.current.key } });
      attempt.current = null;
      setKind(null);
      setMessage("");
      setMayEmail(false);
      setSent(true);
      router.refresh();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setPending(false);
    }
  }

  return (
    <form className="card form-grid" onSubmit={onSubmit} aria-label="Send feedback">
      <fieldset disabled={pending}>
        <legend>What kind?</legend>
        {FEEDBACK_KINDS.map((k) => (
          <label key={k} className="row">
            <input
              type="radio"
              name="kind"
              value={k}
              checked={kind === k}
              onChange={() => setKind(k)}
              required
            />
            <span>{FEEDBACK_KIND_LABELS[k]}</span>
          </label>
        ))}
      </fieldset>
      <div className="field">
        <label htmlFor="feedback-message">Your message</label>
        <textarea
          id="feedback-message"
          rows={6}
          maxLength={FEEDBACK_MAX_LENGTH}
          required
          value={message}
          onChange={(e) => {
            setMessage(e.target.value);
            setSent(false);
          }}
          readOnly={pending}
          aria-describedby="feedback-hint"
        />
        <p className="hint" id="feedback-hint">
          Up to {FEEDBACK_MAX_LENGTH.toLocaleString("en")} characters. Please do not include
          passwords.
        </p>
      </div>
      {from ? (
        <label className="row">
          <input
            type="checkbox"
            checked={includePage}
            disabled={pending}
            onChange={(e) => setIncludePage(e.target.checked)}
          />
          <span>
            Include the page you came from: <code>{from}</code>
          </span>
        </label>
      ) : null}
      <label className="row">
        <input
          type="checkbox"
          checked={mayEmail}
          disabled={pending}
          onChange={(e) => setMayEmail(e.target.checked)}
        />
        <span>You may email me about this</span>
      </label>
      {error ? <Alert tone="error">{error}</Alert> : null}
      {sent ? <Alert tone="success">Sent. Thank you.</Alert> : null}
      <div>
        <button type="submit" className="btn btn-primary" disabled={pending}>
          {pending ? "Sending…" : "Send"}
        </button>
      </div>
    </form>
  );
}
