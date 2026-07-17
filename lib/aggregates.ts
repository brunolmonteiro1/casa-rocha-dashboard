// Agregações interpretativas — SEMPRE sobre pregações codificadas (ai_coded/reviewed),
// com denominador explícito (METHODOLOGY §4). onlyReviewed restringe a percentuais finais.
//
// A média é SEMPRE consciente da família do campo (FAMILY_SEMANTICS em
// score-fields.ts — decisão metodológica irreversível):
//  · presence/applicability → mean_present: só scores ≥1 entram (0 = ausente ≠ fraco);
//    presença e intensidade são separadas (presentCount/codedCount ao lado da média);
//  · quality/aggregate → mean_nonnull (null = não avaliado, nunca vira 0; na
//    qualidade não existe 0). Para agregados de eixo a média do holístico da IA é
//    apenas UM dos quatro números do painel derivado (deriveCorpusAxisPanels);
//  · risk → média sobre não-null incluindo 0 (0 = "sem evidência de risco" é
//    medição real), mas riscos NUNCA entram em média de eixo/lado composto.

import { prisma } from "./db";
import { familyOf, type ScoreFamily } from "./coding/score-fields";
import { PIPELINE_VERSION } from "./coding/versions";

export interface CodedFilter {
  onlyReviewed?: boolean;
  year?: number;
  series?: string;
}

function statusList(onlyReviewed?: boolean): string[] {
  return onlyReviewed ? ["reviewed"] : ["ai_coded", "reviewed"];
}

export async function getCodedScores(filter: CodedFilter) {
  return prisma.sermon.findMany({
    where: {
      isSermon: true,
      ...(filter.year ? { year: filter.year } : {}),
      ...(filter.series ? { series: filter.series } : {}),
      analysis: { analysisStatus: { in: statusList(filter.onlyReviewed) } },
      scores: { isNot: null },
    },
    select: {
      id: true,
      title: true,
      year: true,
      series: true,
      scores: true,
      analysis: {
        select: {
          analysisStatus: true,
          ontologicalVsPragmatic: true,
          pipelineVersion: true,
          scoreMetadataJson: true,
        },
      },
    },
    orderBy: { dateEstimated: "asc" },
  });
}

export type CodedSermon = Awaited<ReturnType<typeof getCodedScores>>[number];

export interface FieldAverage {
  value: number; // média conforme a família (0 quando n=0 — nunca exibir sem checar n)
  n: number; // denominador da média (o que de fato entrou no cálculo)
  codedCount: number; // pregações com o campo avaliado (não-null)
  presentCount: number; // pregações com score ≥1 (presença observada)
  family: ScoreFamily;
}

export function average(rows: CodedSermon[], field: string): FieldAverage {
  const family = familyOf(field);
  const vals = rows
    .map((r) => (r.scores as unknown as Record<string, number | null>)[field])
    .filter((v): v is number => v !== null && v !== undefined);
  const presentCount = vals.filter((v) => v >= 1).length;
  const usable =
    family === "presence" || family === "applicability" ? vals.filter((v) => v >= 1) : vals;
  if (usable.length === 0) return { value: 0, n: 0, codedCount: vals.length, presentCount, family };
  return {
    value: usable.reduce((a, b) => a + b, 0) / usable.length,
    n: usable.length,
    codedCount: vals.length,
    presentCount,
    family,
  };
}

// Composição do corpus por versão de pipeline (promessa de versions.ts: sinalizar
// corpus com versões misturadas — v1 = análise de chamada única, pipelineVersion null).
export interface PipelineBreakdown {
  total: number;
  v3: number; // pipelineVersion === PIPELINE_VERSION atual
  v1: number; // pipelineVersion null (chamada única)
  other: number; // versões multi-etapas antigas (após bumps futuros)
  mixed: boolean;
}

export function pipelineBreakdown(rows: CodedSermon[]): PipelineBreakdown {
  let v3 = 0, v1 = 0, other = 0;
  for (const r of rows) {
    const v = r.analysis?.pipelineVersion ?? null;
    if (v === null) v1++;
    else if (v === PIPELINE_VERSION) v3++;
    else other++;
  }
  const kinds = [v3, v1, other].filter((k) => k > 0).length;
  return { total: rows.length, v3, v1, other, mixed: kinds > 1 };
}

// Eixos do radar: campo agregado representativo por eixo (CODEBOOK §4)
export const RADAR_AXES: { axis: string; field: string }[] = [
  { axis: "Saúde bíblica", field: "biblicalHealthScore" },
  { axis: "Ortodoxia", field: "orthodoxyScore" },
  { axis: "Ortopraxia", field: "orthopraxyScore" },
  { axis: "Espiritualidade", field: "spiritualityScore" },
  { axis: "Comunidade", field: "communityMutualityScore" },
  { axis: "Missão", field: "missionEvangelismScore" },
  { axis: "Vida cotidiana", field: "familyRelationshipsScore" },
  { axis: "Saúde pastoral", field: "pastoralHealthScore" },
];

// Funil de maturidade (Eixo 8): acolhimento → cura → reconstrução → ativação → envio → corresponsabilidade
export const MATURITY_FUNNEL: { label: string; field: string }[] = [
  { label: "Acolhimento dos feridos", field: "healingWoundedScore" },
  { label: "Desconstrução religiosa", field: "religiousDeconstructionScore" },
  { label: "Reconstrução discipular", field: "discipleshipReconstructionScore" },
  { label: "Ativação prática", field: "practicalActivationScore" },
  { label: "Envio dos curados", field: "sendingHealedScore" },
  { label: "Corresponsabilidade", field: "coresponsibilityScore" },
];
