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

const nextConfig: NextConfig = {
  // pdfjs-dist loads its own worker file at run time, so it must stay a plain Node package.
  serverExternalPackages: ["pdfjs-dist"],
  async headers() {
    const noCache = { key: "Cache-Control", value: "no-cache" };
    return [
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
