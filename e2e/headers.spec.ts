import { expect, test, type APIResponse } from "@playwright/test";
import { baseURL, createCourse, createSet, signUp } from "./helpers";
import { PNG_BYTES } from "../src/test/images";

const APP_POLICY = "frame-ancestors 'none'; object-src 'none'; base-uri 'self'; form-action 'self'";

/** Every value sent under a name: two policies would both be enforced, so count them. */
const sent = (response: APIResponse, name: string) =>
  response
    .headersArray()
    .filter((h) => h.name.toLowerCase() === name.toLowerCase())
    .map((h) => h.value);

function expectCommonHeaders(response: APIResponse) {
  expect(sent(response, "X-Content-Type-Options")).toEqual(["nosniff"]);
  expect(sent(response, "Referrer-Policy")).toEqual(["strict-origin-when-cross-origin"]);
  expect(sent(response, "Permissions-Policy")).toEqual([
    "camera=(), microphone=(), geolocation=()",
  ]);
}

test("pages and API routes carry the security headers", async ({ request }) => {
  // A page, a redirect to sign-in, an API route, a refused API call and a missing page.
  for (const path of ["/", "/sign-in", "/settings", "/api/health", "/api/me", "/no-such-page"]) {
    const response = await request.get(path, { maxRedirects: 0 });
    expectCommonHeaders(response);
    expect(sent(response, "Content-Security-Policy"), path).toEqual([APP_POLICY]);
  }
});

test("each code-runner worker keeps exactly its own policy", async ({ request }) => {
  const workers = {
    "js-worker": "default-src 'none'; script-src 'unsafe-eval'",
    "python-worker":
      "default-src 'none'; script-src 'self' 'unsafe-eval' 'wasm-unsafe-eval'; connect-src 'self'",
    "c-compile-worker":
      "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self'",
    "c-run-worker": "default-src 'none'; script-src 'wasm-unsafe-eval'",
  };
  for (const [name, policy] of Object.entries(workers)) {
    const response = await request.get(`/runner/${name}.js`);
    expect(response.status(), name).toBe(200);
    expectCommonHeaders(response);
    expect(sent(response, "Content-Security-Policy"), name).toEqual([policy]);
  }
});

test("a stored image is still served sandboxed", async ({ page }) => {
  await signUp(page);
  const { setId } = await createSet(page, await createCourse(page), []);
  const uploaded = await page.request.post(`/api/question-sets/${setId}/images`, {
    multipart: { file: { name: "dot.png", mimeType: "image/png", buffer: Buffer.from(PNG_BYTES) } },
    headers: { origin: new URL(baseURL()).origin },
  });
  expect(uploaded.status(), await uploaded.text()).toBe(201);
  const { image } = (await uploaded.json()) as { image: { id: string } };
  const response = await page.request.get(`/api/images/${image.id}`);
  expect(response.status()).toBe(200);
  expectCommonHeaders(response);
  expect(sent(response, "Content-Security-Policy")).toEqual([
    "default-src 'none'; frame-ancestors 'none'; sandbox",
  ]);
});
