# Licences for the in-browser C compiler

The app serves a prebuilt clang and linker from the npm package
[`browsercc`](https://github.com/BertalanD/browsercc) 0.1.1 (MIT), built by it from LLVM 20.1.2
with the wasi-sdk 25 sysroot. These are the licences of what is inside; `scripts/copy-clang.mjs`
publishes them next to the files it serves (`/runner/clang/<version>/LICENSES/`).

| Part | Files here | Source |
| --- | --- | --- |
| browsercc | `browsercc-LICENSE.txt` (copied from the package) | npm package |
| clang, lld, compiler-rt | `LLVM-LICENSE.txt` | llvm-project, tag `llvmorg-20.1.2` |
| libc++, libc++abi | `libcxx-LICENSE.txt` | llvm-project, tag `llvmorg-20.1.2` |
| wasi-libc, with musl, cloudlibc and musl-fts | `wasi-libc-*.txt`, `musl-COPYRIGHT.txt`, `cloudlibc-LICENSE.txt`, `musl-fts-COPYING.txt` | wasi-libc, tag `wasi-sdk-25` |
| Emscripten runtime (`clang.js`, `lld.js`) | `emscripten-LICENSE.txt` | emscripten, `main` branch on 2026-12-21 |

Check these again when the `browsercc` version changes.
