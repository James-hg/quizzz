import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AuthForm } from "@/components/AuthForm";
import { safeNextPath } from "@/lib/next-path";
import { getOptionalUser } from "@/server/auth/session";

export const metadata: Metadata = { title: "Create account · Quizzz" };

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const next = safeNextPath((await searchParams).next);
  if (await getOptionalUser()) redirect(next ?? "/");
  return <AuthForm mode="sign-up" next={next} />;
}
