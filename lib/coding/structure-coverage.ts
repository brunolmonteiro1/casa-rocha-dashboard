// B1 — Validador determinístico de cobertura da Etapa A (Plano v4).
// A quantidade de unidades NÃO decide o sucesso da estrutura; a COBERTURA da
// transcrição decide. Calculado sobre os anchors já localizados (locateAnchors):
// nenhum custo de IA. Um bloco extenso sem representação indica que o modelo
// resumiu/ignorou parte do sermão — a etapa vira INCOMPLETE_STRUCTURE e o
// reparo pede apenas as macrounidades ausentes, preservando as válidas.
import type { AnchorLocation } from "./locate-anchors";

export interface CoverageWarning {
  code:
    | "FEW_STRUCTURE_UNITS"
    | "EXCESSIVE_FRAGMENTATION"
    | "LARGE_UNREPRESENTED_GAP"
    | "MISSING_CLOSURE"
    | "MISSING_MIDDLE_SECTION"
    | "LOW_ANCHOR_LOCATION";
  message: string;
}

export interface CoverageGap {
  start: number;
  end: number;
  length: number;
}

export interface StructureCoverage {
  transcriptLength: number;
  totalUnits: number;
  locatedUnits: number;
  coveredChars: number;
  coverageRatio: number; // 0–1 da transcrição representada por unidades localizadas
  gaps: CoverageGap[]; // intervalos NÃO representados, maiores primeiro (até 8)
  largestGapRatio: number;
  hasOpening: boolean;
  hasClosure: boolean;
  middleCovered: boolean;
  warnings: CoverageWarning[];
  incomplete: boolean; // true = não pode ser sucesso completo (INCOMPLETE_STRUCTURE)
}

// Faixa normal de granularidade (E1): abaixo/acima gera aviso, nunca falha por si.
export const NORMAL_UNIT_RANGE = { min: 8, max: 25 } as const;
// Um "bloco extenso" não representado: pelo menos 12% da transcrição E 2.000 chars.
const LARGE_GAP_MIN_RATIO = 0.12;
const LARGE_GAP_MIN_CHARS = 2000;
// Cobertura mínima global para sucesso completo.
const MIN_COVERAGE_RATIO = 0.6;

function mergeIntervals(intervals: { start: number; end: number }[]): { start: number; end: number }[] {
  const sorted = [...intervals].sort((a, b) => a.start - b.start);
  const merged: { start: number; end: number }[] = [];
  for (const iv of sorted) {
    const last = merged[merged.length - 1];
    if (last && iv.start <= last.end) last.end = Math.max(last.end, iv.end);
    else merged.push({ ...iv });
  }
  return merged;
}

export function computeStructureCoverage(transcriptLength: number, anchors: AnchorLocation[]): StructureCoverage {
  const totalUnits = anchors.length;
  const located = anchors.filter(
    (a) => a.locationStatus !== "not_found" && a.startIndex != null && a.endIndex != null && a.endIndex > a.startIndex
  );

  const covered = mergeIntervals(
    located.map((a) => ({
      start: Math.max(0, a.startIndex as number),
      end: Math.min(transcriptLength, a.endIndex as number),
    }))
  );
  const coveredChars = covered.reduce((sum, iv) => sum + (iv.end - iv.start), 0);
  const coverageRatio = transcriptLength > 0 ? coveredChars / transcriptLength : 0;

  // Lacunas = complemento dos intervalos cobertos dentro de [0, len]
  const gaps: CoverageGap[] = [];
  let cursor = 0;
  for (const iv of covered) {
    if (iv.start > cursor) gaps.push({ start: cursor, end: iv.start, length: iv.start - cursor });
    cursor = Math.max(cursor, iv.end);
  }
  if (cursor < transcriptLength) gaps.push({ start: cursor, end: transcriptLength, length: transcriptLength - cursor });
  gaps.sort((a, b) => b.length - a.length);
  const topGaps = gaps.slice(0, 8);
  const largestGapRatio = transcriptLength > 0 && gaps.length > 0 ? gaps[0].length / transcriptLength : 0;

  const hasOpening = covered.length > 0 && covered[0].start <= transcriptLength * 0.08;
  const hasClosure = covered.length > 0 && covered[covered.length - 1].end >= transcriptLength * 0.88;

  // Terço do meio: exige presença substantiva (≥25% da região coberta)
  const midStart = transcriptLength / 3;
  const midEnd = (2 * transcriptLength) / 3;
  const midCoveredChars = covered.reduce((sum, iv) => {
    const s = Math.max(iv.start, midStart);
    const e = Math.min(iv.end, midEnd);
    return sum + Math.max(0, e - s);
  }, 0);
  const middleCovered = midEnd > midStart ? midCoveredChars / (midEnd - midStart) >= 0.25 : true;

  const warnings: CoverageWarning[] = [];
  if (totalUnits < NORMAL_UNIT_RANGE.min) {
    warnings.push({
      code: "FEW_STRUCTURE_UNITS",
      message: `apenas ${totalUnits} unidade(s) discursiva(s) — abaixo da faixa normal (${NORMAL_UNIT_RANGE.min}–${NORMAL_UNIT_RANGE.max}); risco de leitura rasa`,
    });
  }
  if (totalUnits > NORMAL_UNIT_RANGE.max) {
    warnings.push({
      code: "EXCESSIVE_FRAGMENTATION",
      message: `${totalUnits} unidades discursivas — acima da faixa normal (${NORMAL_UNIT_RANGE.min}–${NORMAL_UNIT_RANGE.max}); fragmentação dificulta leitura e eleva custo`,
    });
  }
  const largeGap = topGaps.find((g) => g.length >= Math.max(transcriptLength * LARGE_GAP_MIN_RATIO, LARGE_GAP_MIN_CHARS));
  if (largeGap) {
    warnings.push({
      code: "LARGE_UNREPRESENTED_GAP",
      message: `bloco de ${largeGap.length.toLocaleString("pt-BR")} caracteres (${Math.round((largeGap.length / Math.max(1, transcriptLength)) * 100)}% da transcrição) sem unidade representando (posições ${largeGap.start}–${largeGap.end})`,
    });
  }
  if (!hasClosure) {
    warnings.push({ code: "MISSING_CLOSURE", message: "o fechamento da pregação (últimos ~12%) não está representado por nenhuma unidade" });
  }
  if (!middleCovered) {
    warnings.push({ code: "MISSING_MIDDLE_SECTION", message: "o terço central da pregação está sub-representado (<25% coberto)" });
  }
  // Anchors majoritariamente não localizados: cobertura não é confiável.
  if (totalUnits > 0 && located.length / totalUnits < 0.5) {
    warnings.push({
      code: "LOW_ANCHOR_LOCATION",
      message: `só ${located.length}/${totalUnits} unidades tiveram anchors localizados literalmente — o modelo parafraseou os anchors`,
    });
  }

  const incomplete =
    Boolean(largeGap) ||
    !hasClosure ||
    coverageRatio < MIN_COVERAGE_RATIO ||
    (totalUnits > 0 && located.length / totalUnits < 0.5);

  return {
    transcriptLength,
    totalUnits,
    locatedUnits: located.length,
    coveredChars,
    coverageRatio: Number(coverageRatio.toFixed(4)),
    gaps: topGaps,
    largestGapRatio: Number(largestGapRatio.toFixed(4)),
    hasOpening,
    hasClosure,
    middleCovered,
    warnings,
    incomplete,
  };
}
