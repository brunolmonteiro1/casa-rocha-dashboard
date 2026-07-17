import { describe, it, expect } from "vitest";
import { average, pipelineBreakdown, type CodedSermon } from "@/lib/aggregates";
import { deriveCorpusAxisPanels } from "@/lib/coding/derived-scores";

// Média família-consciente (decisão irreversível #3): mean_present para presença/
// aplicabilidade, mean_nonnull para qualidade, risco com 0 real, null nunca vira 0.

function row(scores: Record<string, number | null>, pipelineVersion: string | null = null): CodedSermon {
  return {
    id: "s",
    title: "t",
    year: 2024,
    series: null,
    scores: scores as unknown,
    analysis: {
      analysisStatus: "reviewed",
      ontologicalVsPragmatic: null,
      pipelineVersion,
      scoreMetadataJson: null,
    },
  } as unknown as CodedSermon;
}

describe("average — família presence (mean_present)", () => {
  it("0 = ausente fica FORA da média; presença e cobertura reportadas separadas", () => {
    const rows = [
      row({ prayerScore: 0 }),
      row({ prayerScore: 4 }),
      row({ prayerScore: 2 }),
      row({ prayerScore: null }),
    ];
    const a = average(rows, "prayerScore");
    expect(a.family).toBe("presence");
    expect(a.value).toBe(3); // (4+2)/2 — o zero não rebaixa
    expect(a.n).toBe(2); // denominador da média = presentes
    expect(a.presentCount).toBe(2);
    expect(a.codedCount).toBe(3); // null = não avaliado, fora até da cobertura
  });

  it("tema ausente em todas → n=0 e value 0 (nunca exibir sem checar n)", () => {
    const a = average([row({ fastingScore: 0 }), row({ fastingScore: 0 })], "fastingScore");
    expect(a.n).toBe(0);
    expect(a.value).toBe(0);
    expect(a.codedCount).toBe(2);
  });
});

describe("average — família quality (mean_nonnull)", () => {
  it("null = não aplicável fica fora; todo não-null conta", () => {
    const rows = [
      row({ homileticExpositionScore: null }),
      row({ homileticExpositionScore: 5 }),
      row({ homileticExpositionScore: 3 }),
    ];
    const a = average(rows, "homileticExpositionScore");
    expect(a.family).toBe("quality");
    expect(a.value).toBe(4);
    expect(a.n).toBe(2);
  });
});

describe("average — família risk (0 é medição real)", () => {
  it("0 = sem evidência de risco ENTRA na média", () => {
    const rows = [row({ passivityRiskScore: 0 }), row({ passivityRiskScore: 4 })];
    const a = average(rows, "passivityRiskScore");
    expect(a.family).toBe("risk");
    expect(a.value).toBe(2);
    expect(a.n).toBe(2);
  });
});

describe("average — família aggregate (holístico da IA)", () => {
  it("média sobre não-null do agregado", () => {
    const rows = [row({ orthodoxyScore: 4 }), row({ orthodoxyScore: null }), row({ orthodoxyScore: 2 })];
    const a = average(rows, "orthodoxyScore");
    expect(a.family).toBe("aggregate");
    expect(a.value).toBe(3);
    expect(a.n).toBe(2);
  });
});

describe("pipelineBreakdown", () => {
  it("classifica v1 (null), v3 (versão atual) e sinaliza corpus misto", () => {
    const b = pipelineBreakdown([
      row({}, null),
      row({}, "coding-v3-multistage"),
      row({}, "coding-v3-multistage"),
    ]);
    expect(b.v1).toBe(1);
    expect(b.v3).toBe(2);
    expect(b.mixed).toBe(true);
  });

  it("corpus uniforme não é misto", () => {
    const b = pipelineBreakdown([row({}, "coding-v3-multistage"), row({}, "coding-v3-multistage")]);
    expect(b.mixed).toBe(false);
    expect(b.v1).toBe(0);
  });
});

describe("deriveCorpusAxisPanels — agregação de corpus por eixo", () => {
  it("média entre pregações dos números do painel, com n por métrica", () => {
    const panels = deriveCorpusAxisPanels([
      // Espiritualidade: oração 4, adoração 2 → presentMean 3; holístico 4
      { prayerScore: 4, worshipScore: 2, spiritualityScore: 4 },
      // nada presente no eixo → não entra em presentMean/top3/amplitude; holístico 2
      { prayerScore: 0, spiritualityScore: 2 },
    ]);
    const spirit = panels.find((p) => p.aggregateField === "spiritualityScore")!;
    expect(spirit.sermons).toBe(2);
    expect(spirit.presentMean.value).toBe(3);
    expect(spirit.presentMean.n).toBe(1);
    expect(spirit.holisticMean.value).toBe(3); // (4+2)/2
    expect(spirit.holisticMean.n).toBe(2);
    expect(spirit.breadthMean.n).toBe(1); // amplitude só onde há presença
  });

  it("riscos ficam fora do painel do eixo pastoral por construção", () => {
    const panels = deriveCorpusAxisPanels([
      { passivityRiskScore: 5, cynicismElitismRiskScore: 5, healingWoundedScore: 2, pastoralHealthScore: 2 },
    ]);
    const pastoral = panels.find((p) => p.aggregateField === "pastoralHealthScore")!;
    expect(pastoral.presentMean.value).toBe(2); // risco 5 não puxa a média
  });
});
