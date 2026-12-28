import type { NextConfig } from "next";

const samples = ["./fixtures/sample-courses/**/*"];

/**
 * The code-runner workers get their own Content-Security-Policy (a worker follows the policy sent
 * with its script). The JavaScript worker can make no requests and load nothing. The Python worker
 * may only load the Pyodide files from this site; it also blocks network APIs itself once Python
 * has loaded. See docs/code-runner.md.
 */
const JS_WORKER_CSP = "default-src 'none'; script-src 'unsafe-eval'";
const PYTHON_WORKER_CSP =
  "default-src 'none'; script-src 'self' 'unsafe-eval' 'wasm-unsafe-eval'; connect-src 'self'";

// C: the compile worker loads the compiler from this site and never runs the program; the run
// worker only needs to turn the compiled bytes into WebAssembly, and can request nothing.
const C_COMPILE_CSP =
  "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self'";
const C_RUN_CSP = "default-src 'none'; script-src 'wasm-unsafe-eval'";

/** Sent with every response. */
const SECURITY_HEADERS = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
];

/**
 * Stops the app being framed, plugins, a changed base address and forms that post elsewhere. It
 * does not restrict scripts. A rule's header replaces one of the same name from an earlier rule or
 * from a route handler.
 */
const APP_CSP = "frame-ancestors 'none'; object-src 'none'; base-uri 'self'; form-action 'self'";

const nextConfig: NextConfig = {
  // pdfjs-dist loads its own worker file at run time, so it must stay a plain Node package.
  serverExternalPackages: ["pdfjs-dist"],
  async headers() {
    const noCache = { key: "Cache-Control", value: "no-cache" };
    return [
      { source: "/:path*", headers: SECURITY_HEADERS },
      // Stored images are left out: their route sends a stricter policy, which this would replace.
      // Before the workers' rules, so that each of those wins and a worker has only its own.
      {
        source: "/((?!api/images/).*)",
        headers: [{ key: "Content-Security-Policy", value: APP_CSP }],
      },
      {
        source: "/runner/js-worker.js",
        headers: [{ key: "Content-Security-Policy", value: JS_WORKER_CSP }, noCache],
      },
      {
        source: "/runner/python-worker.js",
        headers: [{ key: "Content-Security-Policy", value: PYTHON_WORKER_CSP }, noCache],
      },
      {
        source: "/runner/c-compile-worker.js",
        headers: [{ key: "Content-Security-Policy", value: C_COMPILE_CSP }, noCache],
      },
      {
        source: "/runner/c-run-worker.js",
        headers: [{ key: "Content-Security-Policy", value: C_RUN_CSP }, noCache],
      },
      {
        source: "/runner/clang/:path*",
        headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }],
      },
      {
        // Versioned paths never change, so browsers may keep them.
        source: "/runner/pyodide/:path*",
        headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }],
      },
    ];
  },
  // Sample course fixtures are read from disk at request time; make sure deployments ship them.
  outputFileTracingIncludes: {
    "/api/samples": samples,
    "/api/samples/\\[language\\]/load": samples,
  },
};

export default nextConfig;
