/**
 * Small, safe math expression evaluator (no eval).
 * Supports + - * / % ^, parentheses, constants (pi, e) and common functions.
 */

type Token =
  | { t: "num"; v: number }
  | { t: "id"; v: string }
  | { t: "op"; v: string };

const FUNCS: Record<string, (...args: number[]) => number> = {
  sqrt: Math.sqrt,
  cbrt: Math.cbrt,
  abs: Math.abs,
  sin: Math.sin,
  cos: Math.cos,
  tan: Math.tan,
  asin: Math.asin,
  acos: Math.acos,
  atan: Math.atan,
  log: Math.log10,
  log10: Math.log10,
  log2: Math.log2,
  ln: Math.log,
  exp: Math.exp,
  round: Math.round,
  floor: Math.floor,
  ceil: Math.ceil,
  min: Math.min,
  max: Math.max,
  pow: Math.pow,
};

const CONSTS: Record<string, number> = { pi: Math.PI, e: Math.E, tau: Math.PI * 2 };

function tokenize(input: string): Token[] {
  const src = input
    .toLowerCase()
    .replace(/×|✕/g, "*")
    .replace(/÷/g, "/")
    .replace(/\*\*/g, "^")
    .replace(/(\d),(?=\d{3}(?:\D|$))/g, "$1")
    .replace(/\s+/g, "");

  const tokens: Token[] = [];
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (/[0-9.]/.test(ch)) {
      const m = src.slice(i).match(/^(\d+\.?\d*|\.\d+)(e[+-]?\d+)?/);
      if (!m) throw new Error(`Bad number near "${src.slice(i, i + 6)}"`);
      tokens.push({ t: "num", v: Number(m[0]) });
      i += m[0].length;
    } else if (/[a-z]/.test(ch)) {
      const m = src.slice(i).match(/^[a-z][a-z0-9]*/);
      if (!m) throw new Error("Bad identifier");
      tokens.push({ t: "id", v: m[0] });
      i += m[0].length;
    } else if ("+-*/%^(),".includes(ch)) {
      tokens.push({ t: "op", v: ch });
      i += 1;
    } else {
      throw new Error(`Unsupported character "${ch}"`);
    }
  }
  return tokens;
}

export function evaluate(expression: string): number {
  const tokens = tokenize(expression);
  if (tokens.length === 0) throw new Error("Empty expression");
  let pos = 0;

  const peek = () => tokens[pos];
  const isOp = (v: string) => {
    const tk = peek();
    return tk?.t === "op" && tk.v === v;
  };
  const expectOp = (v: string) => {
    if (!isOp(v)) throw new Error(`Expected "${v}"`);
    pos += 1;
  };

  function parseExpr(): number {
    let left = parseTerm();
    while (isOp("+") || isOp("-")) {
      const op = (tokens[pos++] as { v: string }).v;
      const right = parseTerm();
      left = op === "+" ? left + right : left - right;
    }
    return left;
  }

  function parseTerm(): number {
    let left = parseUnary();
    while (isOp("*") || isOp("/") || isOp("%")) {
      const op = (tokens[pos++] as { v: string }).v;
      const right = parseUnary();
      if (op === "*") left *= right;
      else if (op === "/") left /= right;
      else left %= right;
    }
    return left;
  }

  function parseUnary(): number {
    if (isOp("-")) {
      pos += 1;
      return -parseUnary();
    }
    if (isOp("+")) {
      pos += 1;
      return parseUnary();
    }
    return parsePower();
  }

  function parsePower(): number {
    const base = parsePrimary();
    if (isOp("^")) {
      pos += 1;
      return Math.pow(base, parseUnary());
    }
    return base;
  }

  function parsePrimary(): number {
    const tk = peek();
    if (!tk) throw new Error("Unexpected end of expression");

    if (tk.t === "num") {
      pos += 1;
      return tk.v;
    }

    if (tk.t === "id") {
      pos += 1;
      if (isOp("(")) {
        const fn = FUNCS[tk.v];
        if (!fn) throw new Error(`Unknown function "${tk.v}"`);
        pos += 1;
        const args: number[] = [];
        if (!isOp(")")) {
          args.push(parseExpr());
          while (isOp(",")) {
            pos += 1;
            args.push(parseExpr());
          }
        }
        expectOp(")");
        return fn(...args);
      }
      if (tk.v in CONSTS) return CONSTS[tk.v];
      throw new Error(`Unknown name "${tk.v}"`);
    }

    if (tk.v === "(") {
      pos += 1;
      const value = parseExpr();
      expectOp(")");
      return value;
    }

    throw new Error(`Unexpected "${tk.v}"`);
  }

  const result = parseExpr();
  if (pos < tokens.length) throw new Error("Unexpected trailing input");
  if (!Number.isFinite(result)) throw new Error("Result is not a finite number");
  return Number(result.toPrecision(12));
}
