import { describe, expect, it } from "vitest";
import {
  redactDiagnosticText,
  safeDiagnostic,
} from "../../../../src-ui/core/domain/diagnostics";

describe("前端诊断脱敏", () => {
  it("文本中的密钥和请求头字段带前后缀时与对象字段一致遮盖", () => {
    const fields = {
      custom_api_key_suffix: "api-suffix-secret",
      signingKeyId: "signing-suffix-secret",
      customAuthorizationValue: "header-suffix-secret",
    };
    const text = redactDiagnosticText(JSON.stringify(fields));
    for (const value of Object.values(fields))
      expect(text).not.toContain(value);
    expect(text).toContain("REDACTED");
  });
  it("Error 内嵌 JSON 的秘密键带前后缀时仍遮盖完整值", () => {
    const result = safeDiagnostic(
      new Error(
        JSON.stringify({
          credentials: "credential-value",
          passwordHash: "password-value",
          tokenValue: "token-value",
          clientSecretId: "client-value",
          context: "import",
        }),
      ),
    );
    for (const value of [
      "credential-value",
      "password-value",
      "token-value",
      "client-value",
    ])
      expect(result).not.toContain(value);
    expect(result).toContain("import");
  });
  it("保留排错上下文并遮盖秘密字段、URL 凭据和请求头", () => {
    const result = safeDiagnostic({
      operation: "import",
      password: "pw-secret",
      accessToken: "access-secret",
      nested: { api_key: "api-secret", authorization: "Basic basic-secret" },
      url: "https://alice:pass-secret@example.test/import?token=query-secret&item=42#access_token=hash-secret",
    });
    for (const secret of [
      "pw-secret",
      "access-secret",
      "api-secret",
      "basic-secret",
      "alice",
      "pass-secret",
      "query-secret",
      "hash-secret",
    ])
      expect(result).not.toContain(secret);
    expect(result).toContain("import");
    expect(result).toContain("item=42");
  });

  it("Error 的消息、堆栈与多层内嵌 JSON 同样遮盖秘密", () => {
    const nested = JSON.stringify({
      payload: JSON.stringify({
        client_secret: "deep-secret",
        refresh_token: "refresh-secret",
      }),
    });
    const error = new Error(`request failed ${nested}`);
    error.stack = `Error: ${error.message}\nAuthorization: Bearer bearer-secret`;
    const result = safeDiagnostic(error);
    for (const secret of ["deep-secret", "refresh-secret", "bearer-secret"])
      expect(result).not.toContain(secret);
    expect(result).toContain("request failed");
  });

  it("支持日志行和编码后的查询键，不依赖有效 JSON", () => {
    const result = redactDiagnosticText(
      "password = clear-secret\nAuthorization: Basic YWJjOmRlZg==\nhttps://host.test/?api%5Fkey=encoded-secret&ok=yes",
    );
    expect(result).not.toContain("clear-secret");
    expect(result).not.toContain("YWJjOmRlZg==");
    expect(result).not.toContain("encoded-secret");
    expect(result).toContain("ok=yes");
  });

  it("JSON 秘密中的转义引号不会使剩余秘密逃出遮盖范围", () => {
    const secret = 'prefix"tail-secret';
    const json = JSON.stringify({ password: secret, context: "request" });
    for (const text of [
      json,
      JSON.stringify({ payload: json }),
      "failed: " + JSON.stringify({ payload: JSON.stringify({ inner: json }) }),
    ]) {
      const result = safeDiagnostic(new Error(text));
      expect(result).not.toContain("tail-secret");
      expect(result).not.toContain("prefix");
      expect(result).toContain("request");
    }
  });

  it("不执行 getter 或 toJSON，并容忍循环、BigInt 和不可检查对象", () => {
    let reads = 0;
    const value: Record<string, unknown> = {
      n: 4n,
      toJSON() {
        reads++;
        throw new Error("unexpected");
      },
    };
    Object.defineProperty(value, "danger", {
      enumerable: true,
      get() {
        reads++;
        throw new Error("unexpected");
      },
    });
    value.self = value;
    const result = safeDiagnostic(value);
    expect(reads).toBe(0);
    expect(result).toContain("Circular");
    expect(result).toContain("Getter");
    expect(result).toContain("4n");
    expect(() =>
      safeDiagnostic(
        new Proxy(
          {},
          {
            ownKeys() {
              throw new Error("trap");
            },
          },
        ),
      ),
    ).not.toThrow();
  });

  it("超大文本和宽深对象的输出有界，截断时仍遮盖秘密", () => {
    const value = {
      message: `token=${"x".repeat(1000000)}`,
      many: Array.from({ length: 10000 }, (_, i) => ({
        i,
        text: "z".repeat(10000),
      })),
    };
    const result = safeDiagnostic(value);
    expect(result.length).toBeLessThanOrEqual(16384);
    expect(result).not.toContain("x".repeat(32));
    expect(result).toContain("Truncated");
  });

  it("任意大小 BigInt 不会产生无限长度文本", () => {
    const result = safeDiagnostic(10n ** 100000n);
    expect(result.length).toBeLessThan(512);
    expect(result).toContain("Truncated");
  });

  it("转义斜杠 URL 的凭据也被遮盖", () => {
    const escaped = JSON.stringify({
      url: "https://url-user:url-password@example.test/",
    }).replaceAll("/", String.fromCharCode(92) + "/");
    const result = redactDiagnosticText(escaped);
    expect(result).not.toContain("url-user");
    expect(result).not.toContain("url-password");
    expect(result).toContain("example.test");
  });
});
