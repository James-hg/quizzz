import { randomUUID } from "node:crypto";
import { StorageKeyError } from "./types";

const KEY_PATTERN = /^[0-9a-f]{2}\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** A new random key, sharded by its first two characters. File names never become keys. */
export function newStorageKey(): string {
  const id = randomUUID();
  return `${id.slice(0, 2)}/${id}`;
}

/** Only keys this app made are ever used in a path or a URL. */
export function assertStorageKey(key: string): void {
  if (!KEY_PATTERN.test(key)) throw new StorageKeyError(key);
}
