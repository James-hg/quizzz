/**
 * A tiny, declarative expression evaluator for question templates. It is not a programming
 * language and never runs code: it parses arithmetic and string expressions over named
 * parameters and computes them with Python's rules.
 *
 * Supported: integers, decimals, quoted strings (no escapes), True/False, parameter names,
 * `+ - * / // % **`, unary minus, parentheses, the comparisons `== != < <= > >=`, and the
 * functions `abs`, `min`, `max`, `len`, `str`, `int`, `range_sum(start, stop[, step])` (the sum
 * of a Python `range`) and `range_count(start, stop[, step])` (its length).
 */

export type Value = number | string | boolean;
/** Whether a number is a Python float, which prints differently from an integer. */
type Typed = { value: Value; float: boolean };

export class EvaluationError extends Error {}

const MAX_MAGNITUDE = 1e12;
const MAX_STRING = 200;
const MAX_STEPS = 10_000;

type Token = { kind: "number" | "string" | "name" | "op"; text: string };

const TOKEN =
  /\s*(?:(\d+(?:\.\d+)?)|("[^"\\\n]*"|'[^'\\\n]*')|([A-Za-z_]\w*)|(\*\*|\/\/|==|!=|<=|>=|[-+*/%<>(),]))/y;

function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  TOKEN.lastIndex = 0;
  const end = source.trimEnd().length;
  while (TOKEN.lastIndex < end) {
    const match = TOKEN.exec(source);
    if (!match) throw new EvaluationError("unsupported syntax");
    const [, number, string, name, op] = match;
    if (number) tokens.push({ kind: "number", text: number });
    else if (string) tokens.push({ kind: "string", text: string.slice(1, -1) });
    else if (name) tokens.push({ kind: "name", text: name });
    else tokens.push({ kind: "op", text: op! });
  }
  if (tokens.length > 200) throw new EvaluationError("expression too long");
  return tokens;
}

function number(value: number, float: boolean): Typed {
  if (!Number.isFinite(value) || Math.abs(value) > MAX_MAGNITUDE) {
    throw new EvaluationError("number out of range");
  }
  return { value: Object.is(value, -0) ? 0 : value, float };
}

function numeric(t: Typed): number {
  if (typeof t.value !== "number") throw new EvaluationError("expected a number");
  return t.value;
}

function integer(t: Typed): number {
  if (t.float || !Number.isInteger(numeric(t))) throw new EvaluationError("expected an integer");
  return t.value as number;
}

function text(value: string): Typed {
  if (value.length > MAX_STRING) throw new EvaluationError("text too long");
  return { value, float: false };
}

function arithmetic(op: string, a: Typed, b: Typed): Typed {
  if (typeof a.value === "string" || typeof b.value === "string") {
    if (op === "+" && typeof a.value === "string" && typeof b.value === "string") {
      return text(a.value + b.value);
    }
    if (op === "*") {
      const [s, n] = typeof a.value === "string" ? [a, b] : [b, a];
      const times = Math.max(0, integer(n));
      if ((s.value as string).length * times > MAX_STRING) {
        throw new EvaluationError("text too long");
      }
      return text((s.value as string).repeat(times));
    }
    throw new EvaluationError("that operation does not work on text");
  }
  const x = numeric(a);
  const y = numeric(b);
  const float = a.float || b.float;
  switch (op) {
    case "+":
      return number(x + y, float);
    case "-":
      return number(x - y, float);
    case "*":
      return number(x * y, float);
    case "/":
      if (y === 0) throw new EvaluationError("division by zero");
      return number(x / y, true);
    case "//":
      if (y === 0) throw new EvaluationError("division by zero");
      return number(Math.floor(x / y), float);
    case "%": {
      if (y === 0) throw new EvaluationError("division by zero");
      // Python: the result takes the sign of the divisor.
      return number(((x % y) + y) % y, float);
    }
    default: {
      // "**"
      if (Math.abs(y) > 64) throw new EvaluationError("exponent too large");
      if (x === 0 && y < 0) throw new EvaluationError("division by zero");
      if (x < 0 && !Number.isInteger(y)) throw new EvaluationError("not a real number");
      return number(x ** y, float || y < 0);
    }
  }
}

function compare(op: string, a: Typed, b: Typed): Typed {
  if (typeof a.value !== typeof b.value) throw new EvaluationError("cannot compare these");
  const x = a.value as number;
  const y = b.value as number;
  const result = {
    "==": x === y,
    "!=": x !== y,
    "<": x < y,
    "<=": x <= y,
    ">": x > y,
    ">=": x >= y,
  }[op as "=="];
  return { value: result, float: false };
}

function rangeValues(args: Typed[]): number[] {
  const [start, stop, step = 1] = args.map(integer) as [number, number, number?];
  if (args.length < 2 || args.length > 3 || step === 0) throw new EvaluationError("bad range");
  const length = Math.max(0, Math.ceil((stop - start) / step));
  if (length > MAX_STEPS) throw new EvaluationError("range too long");
  return Array.from({ length }, (_, i) => start + i * step);
}

function call(name: string, args: Typed[]): Typed {
  const one = () => {
    if (args.length !== 1) throw new EvaluationError(`${name} takes one value`);
    return args[0]!;
  };
  switch (name) {
    case "abs": {
      const a = one();
      return number(Math.abs(numeric(a)), a.float);
    }
    case "min":
    case "max": {
      if (args.length < 2) throw new EvaluationError(`${name} needs two or more values`);
      return args.reduce((best, next) =>
        (name === "min" ? numeric(next) < numeric(best) : numeric(next) > numeric(best))
          ? next
          : best,
      );
    }
    case "len": {
      const a = one();
      if (typeof a.value !== "string") throw new EvaluationError("len takes text");
      return number([...a.value].length, false);
    }
    case "str":
      return text(formatTyped(one()));
    case "int": {
      const a = one();
      const value = typeof a.value === "string" ? Number(a.value) : numeric(a);
      if (typeof a.value === "string" && !/^\s*-?\d+\s*$/.test(a.value)) {
        throw new EvaluationError("not an integer");
      }
      return number(Math.trunc(value), false);
    }
    case "range_sum":
      return number(
        rangeValues(args).reduce((s, v) => s + v, 0),
        false,
      );
    case "range_count":
      return number(rangeValues(args).length, false);
    default:
      throw new EvaluationError(`unknown function ${name}`);
  }
}

/** A value the way Python's print writes it. */
function formatTyped({ value, float }: Typed): string {
  if (typeof value === "boolean") return value ? "True" : "False";
  if (typeof value === "string") return value;
  if (!float) return String(value);
  const magnitude = Math.abs(value);
  if (magnitude !== 0 && (magnitude < 1e-4 || magnitude >= 1e16)) {
    throw new EvaluationError("number would print in scientific notation");
  }
  return Number.isInteger(value) ? `${value}.0` : String(value);
}

/** Evaluates `source` with the given parameters and returns what `print` would show. */
export function evaluate(source: string, params: Record<string, number | string>): string {
  const tokens = tokenize(source);
  let at = 0;
  let depth = 0;
  const peek = () => (tokens[at]?.kind === "op" ? tokens[at]!.text : undefined);
  const eat = (op: string) => {
    if (peek() !== op) return false;
    at++;
    return true;
  };
  const expect = (op: string) => {
    if (!eat(op)) throw new EvaluationError(`expected ${op}`);
  };

  function comparison(): Typed {
    if (++depth > 40) throw new EvaluationError("expression too deep");
    let left = sum();
    const op = peek();
    if (op && ["==", "!=", "<", "<=", ">", ">="].includes(op)) {
      at++;
      left = compare(op, left, sum());
    }
    depth--;
    return left;
  }
  function sum(): Typed {
    let left = product();
    for (let op = peek(); op === "+" || op === "-"; op = peek()) {
      at++;
      left = arithmetic(op, left, product());
    }
    return left;
  }
  function product(): Typed {
    let left = unary();
    for (let op = peek(); op === "*" || op === "/" || op === "//" || op === "%"; op = peek()) {
      at++;
      left = arithmetic(op, left, unary());
    }
    return left;
  }
  function unary(): Typed {
    if (eat("-")) {
      const value = unary();
      return number(-numeric(value), value.float);
    }
    return power();
  }
  function power(): Typed {
    const base = atom();
    // Right-associative, and binds tighter than a minus on its left: -2 ** 2 is -4.
    return eat("**") ? arithmetic("**", base, unary()) : base;
  }
  function atom(): Typed {
    if (eat("(")) {
      const value = comparison();
      expect(")");
      return value;
    }
    const token = tokens[at++];
    if (!token || token.kind === "op") throw new EvaluationError("unexpected end or symbol");
    if (token.kind === "number") return number(Number(token.text), token.text.includes("."));
    if (token.kind === "string") return text(token.text);
    if (token.text === "True" || token.text === "False") {
      return { value: token.text === "True", float: false };
    }
    if (eat("(")) {
      const args: Typed[] = [];
      if (!eat(")")) {
        do args.push(comparison());
        while (eat(","));
        expect(")");
      }
      return call(token.text, args);
    }
    if (!Object.hasOwn(params, token.text)) throw new EvaluationError(`unknown name ${token.text}`);
    const value = params[token.text]!;
    return typeof value === "string" ? text(value) : number(value, !Number.isInteger(value));
  }

  const result = comparison();
  if (at !== tokens.length) throw new EvaluationError("unsupported syntax");
  return formatTyped(result);
}
