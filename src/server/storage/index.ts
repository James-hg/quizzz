import "server-only";
import { getEnv, type Env } from "@/server/env";
import { LocalStorageAdapter } from "./local";
import { SupabaseStorageAdapter } from "./supabase";
import type { StorageAdapter } from "./types";

export type { StorageAdapter } from "./types";

let adapter: StorageAdapter | undefined;

/** Local disk by default; a private Supabase bucket in the hosted profile. */
export function getStorage(): StorageAdapter {
  adapter ??= createStorage(getEnv());
  return adapter;
}

function createStorage(env: Env): StorageAdapter {
  // `parseEnv` has already required the settings the chosen driver needs.
  if (env.STORAGE_DRIVER === "supabase") {
    return new SupabaseStorageAdapter({
      url: env.SUPABASE_URL!,
      serviceKey: env.SUPABASE_SERVICE_ROLE_KEY!,
      bucket: env.SUPABASE_BUCKET,
    });
  }
  return new LocalStorageAdapter(env.STORAGE_DIR!);
}
