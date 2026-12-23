import { readFileSync } from "node:fs";
import { format } from "node:util";
import { createContext, runInContext } from "node:vm";
import { describe, expect, it } from "vitest";

type Reply = { type: string; status?: string; stdout: string; stderr: string };

/**
 * Loads the JavaScript worker as a plain script with a stand-in global, and runs one program.
 * It only checks how values are written out; e2e/exercises.spec.ts runs the real worker.
 */
function runInWorker(code: string): Promise<Reply> {
  return new Promise((resolve) => {
    const scope: Record<string, unknown> = {
      setTimeout,
      setInterval,
      clearTimeout,
      addEventListener: () => {},
      postMessage: (reply: Reply) => {
        if (reply.type === "done") resolve(reply);
      },
    };
    scope.self = scope;
    createContext(scope);
    runInContext(readFileSync("public/runner/js-worker.js", "utf8"), scope);
    const onmessage = scope.onmessage as (event: unknown) => void;
    onmessage({ data: { code, test: { kind: "io" }, maxOutput: 100_000, timeMs: 2000 } });
  });
}

/** What Node prints for the same arguments. */
const node = (args: string) => `${format(...(new Function(`return [${args}]`)() as unknown[]))}\n`;

const VALUES: [string, string][] = [
  ["special numbers", "NaN, Infinity, -Infinity, -0, 1n"],
  ["special values in an array", "[NaN, Infinity, -Infinity, undefined, null, -0]"],
  ["special values in an object", "{ a: NaN, b: undefined, 'c d': -Infinity }"],
  ["text", "'a', ['b', \"it's\", 'say \"hi\"', 'line\\nbreak', 'back\\\\slash']"],
  ["empty things", "[], {}, new Map(), new Set(), ''"],
  ["maps and sets", "new Map([[1, 2], ['k', [3]]]), new Set([1, 'a'])"],
  [
    "nesting",
    "[[1, [2, [3, [4]]]]], { a: { b: { c: { d: 1 } } } }, { m: { n: { o: new Map() } } }",
  ],
  ["deep containers", "[[[[new Map([[1, 1]]), new Set([1]), [1], {}, []]]]]"],
  ["functions", "function add() {}, class Point {}, () => 1, async function go() {}, [Math.max]"],
  ["class instances", "new (class Point { constructor() { this.x = 1; this.y = 2 } })()"],
  ["no prototype", "Object.create(null), Object.assign(Object.create(null), { a: 1 })"],
  ["itself", "(() => { const a = { name: 'a' }; a.self = a; return a })()"],
  ["itself, twice", "(() => { const a = []; a.push(a, [a]); return { a, b: a } })()"],
  ["holes and extra keys", "[1, , 3], new Array(3), Object.assign([1], { note: 'x' })"],
  ["getters", "{ get a() { return 1 }, set b(v) {} }"],
  ["dates and patterns", "new Date(0), new Date('x'), /ab+/g, [new Date(0)]"],
  ["boxed values", "new Number(3), new String('ab'), new Boolean(false)"],
  ["typed arrays", "new Uint8Array([1, 2, 3])"],
  ["symbols", "Symbol('s'), { [Symbol('k')]: 1 }"],
  ["a long object", "{ alpha: 'x'.repeat(20), beta: 'y'.repeat(20), gamma: 'z'.repeat(20) }"],
  ["a long list of numbers", "Array.from({ length: 30 }, (_, i) => i * i)"],
  ["a long list of text", "Array(40).fill('ab')"],
  ["a list of uneven items", "Array.from({ length: 26 }, (_, i) => 'x'.repeat((i % 7) + 1))"],
  ["a very long list", "Array.from({ length: 250 }, (_, i) => i - 100)"],
  ["a large map", "new Map(Array.from({ length: 120 }, (_, i) => [i, i]))"],
  ["a list of objects", "Array.from({ length: 9 }, (_, i) => ({ id: i, name: 'n' + i }))"],
  ["a grid", "Array.from({ length: 10 }, () => Array(10).fill(0))"],
  ["a nested long list", "{ scores: Array.from({ length: 50 }, (_, i) => i) }"],
];

describe("how console.log shows values", () => {
  it.each(VALUES)("writes %s as Node does", async (_name, args) => {
    const reply = await runInWorker(`console.log(${args});`);
    expect(reply.stderr).toBe("");
    expect(reply.stdout).toBe(node(args));
  });

  it("names an error and its own properties, without a stack", async () => {
    const reply = await runInWorker(
      "class Bad extends Error {}\n" +
        "console.log(new Error('boom'), [new TypeError('no')], new Bad('x'));\n" +
        "console.log(Object.assign(new Error('e'), { code: 7 }));",
    );
    expect(reply.stdout).toBe("Error: boom [ [TypeError: no] ] Bad: x\nError: e { code: 7 }\n");
  });

  it("says when it cannot know what is inside", async () => {
    const reply = await runInWorker("console.log(Promise.resolve(1), new WeakMap());");
    expect(reply.stdout).toBe("Promise { <state not shown> } WeakMap { <items unknown> }\n");
  });
});
