import type { ReactNode } from "react";
import { NavBar } from "@/components/NavBar";
import { isAuthDisabled } from "@/server/auth/local-user";
import { requirePageUser } from "@/server/auth/page";

export default async function AppLayout({ children }: { children: ReactNode }) {
  const user = await requirePageUser();
  return (
    <div data-motion={user.reduceMotion ? "reduce" : undefined}>
      <NavBar name={user.displayName ?? user.name} loginDisabled={isAuthDisabled()} />
      <main id="main" className="page" tabIndex={-1}>
        {children}
      </main>
    </div>
  );
}
