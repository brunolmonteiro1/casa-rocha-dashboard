import { describe, it, expect } from "vitest";
import { buildAuditStagePrompt, parseAuditStageResponse } from "@/lib/coding/auditStagePrompt";

// Etapa E — auditoria semântica (§11): só relata; nada é aplicado automaticamente.

describe("parseAuditStageResponse", () => {
  it("resposta válida com issues passa", () => {
    const r = parseAuditStageResponse({
      auditStatus: "approved_with_warnings",
      issues: [{ type: "conditional_applicability", field: "reconstructionAfterCritiqueScore", severity: "medium", description: "crítica baixa com reconstrução alta" }],
      suggestedCorrections: [],
      needsHumanReview: true,
      reviewReason: "coerência da crítica",
      confidenceAfterAudit: "medium",
    });
    expect(r.success).toBe(true);
    if (r.success) expect(r.data.auditStatus).toBe("approved_with_warnings");
  });

  it("auditStatus desconhecido normaliza para human_review_required com registro (fail-safe)", () => {
    const r = parseAuditStageResponse({ auditStatus: "tudo_certo", issues: [], needsHumanReview: false });
    expect(r.success).toBe(true);
    if (r.success) {
      expect(r.data.auditStatus).toBe("human_review_required");
      expect(r.normalizations.some((n) => n.received === "tudo_certo")).toBe(true);
    }
  });

  it("shape vazio cai em defaults conservadores (needsHumanReview true)", () => {
    const r = parseAuditStageResponse({ auditStatus: "approved" });
    expect(r.success).toBe(true);
    if (r.success) expect(r.data.needsHumanReview).toBe(true);
  });

  it("arrays tipados (scoreIssues/classificationIssues/evidenceIssues/coverageIssues) parseiam", () => {
    const r = parseAuditStageResponse({
      auditStatus: "approved_with_warnings",
      needsHumanReview: true,
      scoreIssues: [{ field: "spiritualityScore", currentScore: 2, suggestedRange: [3, 4], reason: "conteúdo espiritual denso rebaixado por falta de método" }],
      classificationIssues: [{ field: "critic_target", currentValue: "barganha_financeira", suggestedValue: "religiosidade_superficial", reason: "alvo real é a religiosidade" }],
      evidenceIssues: [{ field: "kingdomTheologyScore", issue: "citação não sustenta o score 4" }],
      coverageIssues: [{ area: "fechamento", issue: "bloco final omitido da síntese" }],
    });
    expect(r.success).toBe(true);
    if (r.success) {
      expect(r.data.scoreIssues[0].field).toBe("spiritualityScore");
      expect(r.data.scoreIssues[0].suggestedRange).toEqual([3, 4]);
      expect(r.data.classificationIssues[0].suggestedValue).toBe("religiosidade_superficial");
      expect(r.data.evidenceIssues[0].field).toBe("kingdomTheologyScore");
      expect(r.data.coverageIssues[0].area).toBe("fechamento");
    }
  });

  it("arrays tipados ausentes caem para [] (compat. com runs antigos)", () => {
    const r = parseAuditStageResponse({ auditStatus: "approved", needsHumanReview: false, issues: [] });
    expect(r.success).toBe(true);
    if (r.success) {
      expect(r.data.scoreIssues).toEqual([]);
      expect(r.data.classificationIssues).toEqual([]);
      expect(r.data.evidenceIssues).toEqual([]);
      expect(r.data.coverageIssues).toEqual([]);
    }
  });

  it("scoreIssue malformado (suggestedRange inválido) cai para null sem quebrar", () => {
    const r = parseAuditStageResponse({
      auditStatus: "approved_with_warnings",
      needsHumanReview: true,
      scoreIssues: [{ field: "orthopraxyScore", currentScore: 1, suggestedRange: "2-3", reason: "convocações práticas reais" }],
    });
    expect(r.success).toBe(true);
    if (r.success) expect(r.data.scoreIssues[0].suggestedRange).toBeNull();
  });
});

describe("buildAuditStagePrompt — formato tipado", () => {
  it("o prompt pede os arrays tipados e a régua densidade×método", () => {
    const { system } = buildAuditStagePrompt({
      title: "t", structureMap: "", interpretationSummary: "", categoricalJson: "{}",
      scoreMetadataJson: "{}", locatedEvidence: [], conditionalFindings: [],
    });
    expect(system).toContain("scoreIssues");
    expect(system).toContain("classificationIssues");
    expect(system).toContain("DENSIDADE");
  });
});

describe("buildAuditStagePrompt", () => {
  it("NÃO inclui a transcrição integral; inclui evidências e achados determinísticos", () => {
    const { system, user } = buildAuditStagePrompt({
      title: "Teste",
      structureMap: "TESE: x",
      interpretationSummary: "AFIRMAÇÃO CENTRAL: y",
      categoricalJson: "{}",
      scoreMetadataJson: "{}",
      locatedEvidence: [{ field: "christologyScore", score: 4, quote: "trecho literal localizado" }],
      conditionalFindings: ["crítica contextual baixa (2) com reconstrução alta (4)"],
    });
    expect(user).not.toContain("TRANSCRIÇÃO COMPLETA");
    expect(user).toContain("EVIDÊNCIAS LOCALIZADAS");
    expect(user).toContain("christologyScore");
    expect(user).toContain("ACHADOS DETERMINÍSTICOS");
    expect(system).toContain("NUNCA recodifica");
    expect(system).toContain("frase isolada");
  });
});
