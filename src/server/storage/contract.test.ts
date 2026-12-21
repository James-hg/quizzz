import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { LocalStorageAdapter } from "./local";
import { SupabaseStorageAdapter } from "./supabase";
import { StorageKeyError, StorageNotFoundError, type StorageAdapter } from "./types";

const SERVICE_KEY = "test-service-key";
const BASE = "https://project.supabase.co/storage/v1/object";

/**
 * Stands in for the Storage HTTP API, answering the requests the client library sends. It shows
 * that the adapter behaves like the local one; it does not show how Supabase itself behaves.
 */
function fakeSupabase() {
  const objects = new Map<string, Uint8Array>();
  const notFound = () =>
    Response.json({ statusCode: "404", error: "not_found", message: "x" }, { status: 400 });
  const fake: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    expect(request.headers.get("authorization")).toBe(`Bearer ${SERVICE_KEY}`);
    const url = request.url.split("?")[0]!;
    expect(url.startsWith(`${BASE}/`)).toBe(true);
    const target = url.slice(BASE.length + 1);
    if (request.method === "DELETE") {
      const { prefixes } = (await request.json()) as { prefixes: string[] };
      for (const key of prefixes) objects.delete(`${target}/${key}`);
      return Response.json([]);
    }
    if (request.method === "POST") {
      if (objects.has(target)) return Response.json({ message: "exists" }, { status: 409 });
      objects.set(target, new Uint8Array(await request.arrayBuffer()));
      return Response.json({ Id: "1", Key: target });
    }
    const info = target.startsWith("info/");
    const found = objects.get(info ? target.slice("info/".length) : target);
    if (!found) return notFound();
    return info ? Response.json({ name: target }) : new Response(Buffer.from(found));
  };
  return fake;
}

let dir: string | undefined;
afterAll(async () => {
  if (dir) await rm(dir, { recursive: true, force: true });
});

const adapters: [string, () => Promise<StorageAdapter>][] = [
  [
    "local",
    async () => {
      dir = await mkdtemp(path.join(os.tmpdir(), "quizzz-contract-"));
      return new LocalStorageAdapter(dir);
    },
  ],
  [
    "supabase",
    async () =>
      new SupabaseStorageAdapter({
        url: "https://project.supabase.co/",
        serviceKey: SERVICE_KEY,
        bucket: "quizzz",
        fetch: fakeSupabase(),
      }),
  ],
];

describe.each(adapters)("%s storage", (_, make) => {
  it("stores bytes under a new random key and gives them back", async () => {
    const storage = await make();
    const bytes = Uint8Array.from([0, 255, 10, 13, 128]);
    const key = await storage.put(bytes);
    expect(key).toMatch(/^[0-9a-f]{2}\/[0-9a-f-]{36}$/);
    expect(await storage.put(bytes)).not.toBe(key);
    expect(await storage.exists(key)).toBe(true);
    expect([...(await storage.get(key))]).toEqual([...bytes]);
  });

  it("deletes, and treats deleting a missing key as done", async () => {
    const storage = await make();
    const key = await storage.put(Buffer.from("x"));
    await storage.delete(key);
    expect(await storage.exists(key)).toBe(false);
    await expect(storage.get(key)).rejects.toBeInstanceOf(StorageNotFoundError);
    await expect(storage.delete(key)).resolves.toBeUndefined();
  });

  it("refuses keys it did not make", async () => {
    const storage = await make();
    for (const key of ["../secret", "aa/../../x", "plain", "other-bucket/aa/bb"]) {
      await expect(storage.get(key)).rejects.toBeInstanceOf(StorageKeyError);
      await expect(storage.delete(key)).rejects.toBeInstanceOf(StorageKeyError);
      await expect(storage.exists(key)).rejects.toBeInstanceOf(StorageKeyError);
    }
  });
});
