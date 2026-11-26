// 诊断仅保留有界的描述数据，不读取访问器，也不调用输入对象的方法。
// Modified by OpenAI Codex — 2026-11-26
const MAX_OUTPUT = 16384;
const MAX_TEXT = 65536;
const TRUNCATED = "[Truncated]";
const REDACTED = "[REDACTED]";
const secretKey =
  /password|passwd|pwd|token|secret|authorization|cookie|credential|privatekey|apikey|accesskey|signingkey/i;

function isSecretKey(key: string): boolean {
  let decoded = key;
  for (let i = 0; i < 3; i++) {
    try {
      const next = decodeURIComponent(decoded);
      if (next === decoded) break;
      decoded = next;
    } catch {
      break;
    }
  }
  return secretKey.test(decoded.replace(/[^a-z0-9]/gi, ""));
}

function limit(text: string, length: number): string {
  return text.length > length
    ? text.slice(0, length - TRUNCATED.length) + TRUNCATED
    : text;
}

function redactLayer(text: string): string {
  return text
    .replace(
      /(\b[a-z][a-z0-9+.-]{0,24}:\/\/)[^\s/@]+@/gi,
      "$1" + REDACTED + "@",
    )
    .replace(
      /([?&#])([^=&#\s]+)=([^&#\s"']*)/g,
      (all, prefix: string, key: string) =>
        isSecretKey(key) ? prefix + key + "=" + REDACTED : all,
    )
    .replace(
      /(["']?\b(?:proxy[-_ ]?)?authorization["']?\s*[:=]\s*)(?:"(?:\\.|[^"\\])*"?|'(?:\\.|[^'\\])*'?|[^,;}\r\n]*)/gi,
      '$1"' + REDACTED + '"',
    )
    .replace(
      /(["']?\b[a-z0-9_-]{0,96}(?:password|passwd|pwd|token|secret|credential|cookie|authorization|api[-_ ]?key|access[-_ ]?key|private[-_ ]?key|signing[-_ ]?key)[a-z0-9_-]{0,96}["']?\s*[:=]\s*)(?:"(?:\\.|[^"\\])*"?|'(?:\\.|[^'\\])*'?|[^,;&}\]\r\n]*)/gi,
      '$1"' + REDACTED + '"',
    );
}

/** 遮盖诊断文本中的凭据；多层 JSON 只解码转义，不执行输入方法。 */
export function redactDiagnosticText(text: string): string {
  let result = text.slice(0, MAX_TEXT);
  // 每层先遮盖再解码，避免秘密中的转义引号提前结束值范围。
  for (let i = 0; i < 16; i++) {
    result = redactLayer(result);
    const decoded = result
      .replace(/\\u([0-9a-f]{4})/gi, (_all, hex: string) =>
        String.fromCharCode(parseInt(hex, 16)),
      )
      .replace(/\\(["'\\/])/g, "$1");
    if (decoded === result) break;
    result = decoded;
  }
  result = redactLayer(result);
  return limit(result + (text.length > MAX_TEXT ? TRUNCATED : ""), MAX_OUTPUT);
}

/** 序列化异常或任意拒绝值；循环、深宽对象和异常代理均不会阻断诊断。 */
export function safeDiagnostic(value: unknown): string {
  const seen = new WeakSet<object>();
  let remaining = 128;
  function visit(input: unknown, depth: number): unknown {
    if (--remaining < 0 || depth > 6) return TRUNCATED;
    if (typeof input === "string")
      return limit(redactDiagnosticText(input), 4096);
    if (
      input === null ||
      typeof input === "number" ||
      typeof input === "boolean"
    )
      return input;
    if (typeof input === "bigint")
      return input > 10n ** 128n || input < -(10n ** 128n)
        ? "[BigInt: Truncated]"
        : String(input) + "n";
    if (typeof input === "undefined") return "[Undefined]";
    if (typeof input === "symbol") return "[Symbol]";
    if (typeof input === "function") return "[Function]";
    if (typeof input !== "object") return "[Unknown]";
    if (seen.has(input)) return "[Circular]";
    seen.add(input);
    try {
      // 使用无原型副本，避免名为 __proto__ 或 toJSON 的输入影响序列化。
      const output: Record<string, unknown> = Object.create(null);
      const keys = Reflect.ownKeys(input);
      for (const key of keys.slice(0, 32)) {
        if (remaining <= 0) {
          output.$truncated = TRUNCATED;
          break;
        }
        if (typeof key !== "string") continue;
        const name = limit(redactDiagnosticText(key), 256);
        if (key.length > 256 || isSecretKey(key)) {
          output[name] = REDACTED;
          continue;
        }
        const property = Object.getOwnPropertyDescriptor(input, key);
        output[name] = !property
          ? "[Unavailable]"
          : "value" in property
            ? visit(property.value, depth + 1)
            : "[Getter]";
      }
      if (keys.length > 32) output.$truncated = TRUNCATED;
      return output;
    } catch {
      return "[Uninspectable]";
    }
  }
  try {
    return limit(JSON.stringify(visit(value, 0)), MAX_OUTPUT);
  } catch {
    return "[Unserializable]";
  }
}
