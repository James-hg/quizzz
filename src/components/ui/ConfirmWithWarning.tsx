"use client";

import { useState } from "react";
import { Alert } from "./Alert";

type Props = {
  label: string;
  /** What will happen, shown before the student confirms. */
  warning: string;
  confirmLabel: string;
  onConfirm: () => void | Promise<void>;
  danger?: boolean;
  disabled?: boolean;
};

/** Like `ConfirmButton`, for an action whose effects need saying before it is confirmed. */
export function ConfirmWithWarning({
  label,
  warning,
  confirmLabel,
  onConfirm,
  danger,
  disabled,
}: Props) {
  const [asking, setAsking] = useState(false);
  const tone = danger ? "btn btn-danger btn-small" : "btn btn-small";
  if (!asking) {
    return (
      <button type="button" className={tone} onClick={() => setAsking(true)} disabled={disabled}>
        {label}
      </button>
    );
  }
  return (
    <div className="stack-sm" role="group" aria-label={`Confirm: ${label}`}>
      <Alert tone="warning">{warning}</Alert>
      <div className="row">
        <button
          type="button"
          className={tone}
          onClick={async () => {
            setAsking(false);
            await onConfirm();
          }}
        >
          {confirmLabel}
        </button>
        <button type="button" className="btn btn-small" onClick={() => setAsking(false)}>
          Cancel
        </button>
      </div>
    </div>
  );
}
