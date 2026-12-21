import "server-only";
import { StorageApiError, StorageClient } from "@supabase/storage-js";
import { assertStorageKey, newStorageKey } from "./keys";
import { StorageNotFoundError, type StorageAdapter } from "./types";

export type SupabaseStorageConfig = {
  url: string;
  /** The service key. It can read every object, so it stays on the server. */
  serviceKey: string;
  bucket: string;
  /** Test seam. */
  fetch?: typeof fetch;
};

const isMissing = (error: unknown) =>
  error instanceof StorageApiError &&
  (error.code === "NoSuchKey" || error.status === 404 || error.statusCode === "404");

/**
 * Stores files in a private Supabase Storage bucket. Files are only read through the app, which
 * checks ownership first: no public or signed URL is ever handed out.
 */
export class SupabaseStorageAdapter implements StorageAdapter {
  private readonly files;

  constructor({ url, serviceKey, bucket, fetch }: SupabaseStorageConfig) {
    const client = new StorageClient(
      `${url.replace(/\/+$/, "")}/storage/v1`,
      { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` },
      fetch,
    );
    this.files = client.from(bucket);
  }

  async put(data: Uint8Array): Promise<string> {
    const key = newStorageKey();
    const { error } = await this.files.upload(key, data, {
      contentType: "application/octet-stream",
      upsert: false,
    });
    if (error) throw error;
    return key;
  }

  async get(key: string): Promise<Buffer> {
    assertStorageKey(key);
    const { data, error } = await this.files.download(key);
    if (error) {
      // The download error for a missing object does not always say which it is, so ask.
      if (isMissing(error) || !(await this.exists(key))) throw new StorageNotFoundError(key);
      throw error;
    }
    return Buffer.from(await data.arrayBuffer());
  }

  async delete(key: string): Promise<void> {
    assertStorageKey(key);
    const { error } = await this.files.remove([key]);
    if (error && !isMissing(error)) throw error;
  }

  async exists(key: string): Promise<boolean> {
    assertStorageKey(key);
    const { error } = await this.files.info(key);
    if (!error) return true;
    if (isMissing(error)) return false;
    throw error;
  }
}
