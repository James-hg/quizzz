"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { authClient } from "@/lib/client/auth-client";
import { confirmDiscard } from "./editor/useUnsavedWarning";

export function SignOutButton() {
  const router = useRouter();
  const [pending, setPending] = useState(false);

  async function signOut() {
    if (!confirmDiscard()) return;
    setPending(true);
    try {
      await authClient.signOut();
    } finally {
      router.replace("/sign-in");
      router.refresh();
    }
  }

  return (
    <button type="button" className="btn btn-quiet" onClick={signOut} disabled={pending}>
      Sign out
    </button>
  );
}
