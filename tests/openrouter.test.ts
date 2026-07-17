import { describe, it, expect, vi, afterEach } from "vitest";
import { chatCompletion, extractJson } from "@/lib/coding/openrouter";

// Cliente OpenRouter: detecção de truncação por limite de tokens (finish_reason
// "length") — a causa das falhas "sem conteúdo"/"falha de JSON" com modelos de
// raciocínio, cujo chain-of-thought consome o orçamento de saída.

function stubFetch(payload: unknown) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(JSON.stringify(payload), { status: 200, headers: { "Content-Type": "application/json" } }))
  );
}

const OLD_KEY = process.env.OPENROUTER_API_KEY;

afterEach(() => {
  vi.unstubAllGlobals();
  if (OLD_KEY === undefined) delete process.env.OPENROUTER_API_KEY;
  else process.env.OPENROUTER_API_KEY = OLD_KEY;
});

describe("chatCompletion — truncação por limite de tokens", () => {
  it("finish_reason=length com raciocínio → erro explícito de truncação (não 'sem conteúdo')", async () => {
    process.env.OPENROUTER_API_KEY = "test";
    stubFetch({
      id: "gen-x",
      model: "deepseek/deepseek-v4-pro",
      choices: [{ finish_reason: "length", message: { content: "" } }],
      usage: { completion_tokens: 6000, completion_tokens_details: { reasoning_tokens: 5441 } },
    });
    await expect(chatCompletion({ model: "deepseek/deepseek-v4-pro", system: "s", user: "u", maxTokens: 6000 }))
      .rejects.toThrow(/truncada pelo limite de tokens.*5441 tokens gastos em raciocínio/);
  });

  it("native_finish_reason=length também é detectado", async () => {
    process.env.OPENROUTER_API_KEY = "test";
    stubFetch({ choices: [{ native_finish_reason: "length", message: { content: "{\"a\":1" } }] });
    await expect(chatCompletion({ model: "x/y", system: "s", user: "u" })).rejects.toThrow(/truncada pelo limite/);
  });

  it("resposta completa (finish_reason=stop) passa normalmente", async () => {
    process.env.OPENROUTER_API_KEY = "test";
    stubFetch({ id: "g", model: "x/y", choices: [{ finish_reason: "stop", message: { content: "{\"ok\":true}" } }], usage: { total_tokens: 10 } });
    const res = await chatCompletion({ model: "x/y", system: "s", user: "u" });
    expect(extractJson(res.content)).toEqual({ ok: true });
    expect(res.requestId).toBe("g");
  });

  it("conteúdo vazio SEM length ainda cai em 'sem conteúdo'", async () => {
    process.env.OPENROUTER_API_KEY = "test";
    stubFetch({ choices: [{ finish_reason: "stop", message: { content: "" } }] });
    await expect(chatCompletion({ model: "x/y", system: "s", user: "u" })).rejects.toThrow(/sem conteúdo/);
  });
});
