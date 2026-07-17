import { describe, it, expect } from "vitest";
import { aggregateGapHypotheses, minRecurrence, formatGapHypothesis } from "@/lib/diagnostics/gap-hypotheses";

// gap_analysis agregado sob regras G3: recorrência mínima; ausência pontual não
// vira ponto cego; sempre hipótese (nunca acusação).

describe("minRecurrence (mesma régua do G3)", () => {
  it("mínimo 3, ou 30% do conjunto", () => {
    expect(minRecurrence(4)).toBe(3);
    expect(minRecurrence(20)).toBe(6); // ceil(20*0.3)
    expect(minRecurrence(1)).toBe(1); // não exige mais que o conjunto
  });
});

describe("aggregateGapHypotheses", () => {
  it("só temas com recorrência mínima entram; ausência pontual fica fora", () => {
    const perSermon = [
      { notDeveloped: ["Escatologia", "Finanças"] },
      { notDeveloped: ["escatologia"] },
      { notDeveloped: ["ESCATOLOGIA", "vocação"] },
      { notDeveloped: ["escatologia "] },
    ];
    const out = aggregateGapHypotheses(perSermon, 4);
    // denominador 4 → mínimo 3; só escatologia atinge (4×), finanças/vocação (1×) saem
    expect(out).toHaveLength(1);
    expect(out[0].count).toBe(4);
    expect(out[0].denominator).toBe(4);
  });

  it("normaliza acento/caixa/espaço e conta 1 por pregação", () => {
    const perSermon = [
      { notDeveloped: ["Missão", "missão", "MISSAO"] }, // mesma pregação → 1
      { notDeveloped: ["missao"] },
      { notDeveloped: ["Missão"] },
    ];
    const out = aggregateGapHypotheses(perSermon, 3);
    expect(out).toHaveLength(1);
    expect(out[0].count).toBe(3);
  });

  it("conjunto sem recorrência → vazio (nada de ponto cego forçado)", () => {
    const out = aggregateGapHypotheses([{ notDeveloped: ["a"] }, { notDeveloped: ["b"] }], 8);
    expect(out).toHaveLength(0);
  });

  it("formata como hipótese com denominador, nunca acusação", () => {
    const txt = formatGapHypothesis({ theme: "escatologia", count: 3, denominator: 8 });
    expect(txt).toContain("3 de 8");
    expect(txt.toLowerCase()).toContain("hipótese");
    expect(txt.toLowerCase()).toContain("não é acusação");
  });
});
