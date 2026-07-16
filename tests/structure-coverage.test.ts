// B1 — validador determinístico de cobertura da Etapa A.
import { describe, expect, it } from "vitest";
import type { AnchorLocation } from "@/lib/coding/locate-anchors";
import { computeStructureCoverage } from "@/lib/coding/structure-coverage";

const LEN = 40_000;

function unit(order: number, start: number, end: number, status: AnchorLocation["locationStatus"] = "exact"): AnchorLocation {
  return { order, startIndex: start, endIndex: end, locationStatus: status };
}

// 12 unidades contíguas cobrindo a transcrição inteira.
function fullCoverage(): AnchorLocation[] {
  const step = LEN / 12;
  return Array.from({ length: 12 }, (_, i) => unit(i + 1, Math.floor(i * step), Math.floor((i + 1) * step)));
}

describe("computeStructureCoverage (B1)", () => {
  it("cobertura contígua completa é sucesso sem avisos", () => {
    const cov = computeStructureCoverage(LEN, fullCoverage());
    expect(cov.incomplete).toBe(false);
    expect(cov.warnings).toEqual([]);
    expect(cov.coverageRatio).toBeGreaterThan(0.95);
    expect(cov.hasOpening).toBe(true);
    expect(cov.hasClosure).toBe(true);
    expect(cov.middleCovered).toBe(true);
  });

  it("poucas unidades geram FEW_STRUCTURE_UNITS sem, por si, falhar", () => {
    // 5 unidades que ainda cobrem tudo (agrupamento grosso, mas completo)
    const step = LEN / 5;
    const anchors = Array.from({ length: 5 }, (_, i) => unit(i + 1, Math.floor(i * step), Math.floor((i + 1) * step)));
    const cov = computeStructureCoverage(LEN, anchors);
    expect(cov.warnings.map((w) => w.code)).toContain("FEW_STRUCTURE_UNITS");
    expect(cov.incomplete).toBe(false); // cobertura decide, não contagem
  });

  it("mais de 25 unidades geram EXCESSIVE_FRAGMENTATION", () => {
    const step = LEN / 30;
    const anchors = Array.from({ length: 30 }, (_, i) => unit(i + 1, Math.floor(i * step), Math.floor((i + 1) * step)));
    const cov = computeStructureCoverage(LEN, anchors);
    expect(cov.warnings.map((w) => w.code)).toContain("EXCESSIVE_FRAGMENTATION");
    expect(cov.incomplete).toBe(false);
  });

  it("bloco extenso não representado torna a estrutura INCOMPLETA", () => {
    // cobre só o primeiro terço e o fim — lacuna gigante no meio
    const anchors = [unit(1, 0, 13_000), unit(2, 36_000, LEN)];
    const cov = computeStructureCoverage(LEN, anchors);
    expect(cov.warnings.map((w) => w.code)).toContain("LARGE_UNREPRESENTED_GAP");
    expect(cov.incomplete).toBe(true);
    expect(cov.gaps[0].length).toBeGreaterThan(20_000);
  });

  it("fechamento ausente gera MISSING_CLOSURE e incompleta", () => {
    // cobre até 80% — os últimos 20% (conclusão) ficam de fora
    const step = (LEN * 0.8) / 10;
    const anchors = Array.from({ length: 10 }, (_, i) => unit(i + 1, Math.floor(i * step), Math.floor((i + 1) * step)));
    const cov = computeStructureCoverage(LEN, anchors);
    expect(cov.warnings.map((w) => w.code)).toContain("MISSING_CLOSURE");
    expect(cov.incomplete).toBe(true);
  });

  it("anchors majoritariamente não localizados invalidam a cobertura", () => {
    const anchors = [
      unit(1, 0, 20_000),
      unit(2, 20_000, LEN),
      unit(3, 0, 0, "not_found"),
      unit(4, 0, 0, "not_found"),
      unit(5, 0, 0, "not_found"),
    ];
    const cov = computeStructureCoverage(LEN, anchors);
    expect(cov.warnings.map((w) => w.code)).toContain("LOW_ANCHOR_LOCATION");
    expect(cov.incomplete).toBe(true);
  });

  it("terço central sub-representado gera MISSING_MIDDLE_SECTION", () => {
    // começo e fim cobertos; miolo quase vazio (lacuna grande também dispara)
    const anchors = [unit(1, 0, 12_000), unit(2, 30_000, LEN)];
    const cov = computeStructureCoverage(LEN, anchors);
    expect(cov.warnings.map((w) => w.code)).toContain("MISSING_MIDDLE_SECTION");
    expect(cov.incomplete).toBe(true);
  });
});
