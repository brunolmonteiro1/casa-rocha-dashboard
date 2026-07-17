// Relatório executivo (Fase 6): gera dados estruturados e Markdown.
// Percentuais finais SÓ sobre `reviewed`; modo preliminar (ai_coded) é rotulado como tal.

import {
  average,
  getCodedScores,
  pipelineBreakdown,
  MATURITY_FUNNEL,
  RADAR_AXES,
  type CodedSermon,
  type PipelineBreakdown,
} from "./aggregates";
import { prisma } from "./db";
import { SCORE_FIELDS } from "./coding/score-fields";

// G1 — status honesto de cobertura (compartilhado com o Modo Diagnóstico Interno):
// "final" só com 100% do corpus revisado.
export type CoverageLevel = "piloto" | "preliminar" | "parcial" | "final";

export function coverageLevel(reviewed: number, corpus: number): CoverageLevel {
  return reviewed >= corpus && corpus > 0 ? "final" : reviewed >= 50 ? "parcial" : reviewed >= 10 ? "preliminar" : "piloto";
}

export const COVERAGE_LABELS: Record<CoverageLevel, string> = {
  piloto: "PILOTO (1–9 pregações revisadas)",
  preliminar: "PRELIMINAR (10–49 revisadas)",
  parcial: "PARCIAL (corpus incompleto)",
  final: "FINAL (100% do corpus revisado)",
};

export interface RankedField {
  label: string;
  value: number; // média entre presentes (presença/aplicabilidade) ou entre avaliadas (qualidade)
  n: number; // denominador da média
  present: number; // pregações onde o tema aparece (score ≥1)
  coded: number; // pregações onde o campo foi avaliado (não-null)
}

export interface ReportData {
  generatedAt: string;
  mode: "final" | "preliminar";
  coverage: CoverageLevel;
  // G2 — confiabilidade só com amostra suficiente.
  reliabilityStatus: "amostra_insuficiente" | "preliminar" | "ok";
  totals: { sermons: number; coded: number; reviewed: number; used: number };
  pipeline: PipelineBreakdown;
  axes: { axis: string; value: number; n: number }[];
  strengths: RankedField[];
  opportunities: RankedField[];
  funnel: { label: string; value: number; n: number; present: number; coded: number }[];
  iscByYear: { year: number; isc: number; n: number }[];
  bySeries: { series: string; n: number; orthodoxy: number | null; orthopraxy: number | null }[];
  doctrines: { label: string; avg: number; n: number; present: number; coded: number; central: number }[];
  reliability: { axis: string; exact: number; adjacent: number; n: number }[] | null;
}

const AGGREGATE_FIELDS = new Set([
  "orthodoxyScore", "orthopraxyScore", "spiritualityScore", "pastoralHealthScore", "biblicalHealthScore",
]);

export async function buildReportData(preliminary: boolean): Promise<ReportData> {
  const onlyReviewed = !preliminary;
  const [rows, sermons, coded, reviewed, satRows] = await Promise.all([
    getCodedScores({ onlyReviewed }),
    prisma.sermon.count({ where: { isSermon: true } }),
    prisma.sermonAnalysis.count({ where: { analysisStatus: "ai_coded" } }),
    prisma.sermonAnalysis.count({ where: { analysisStatus: "reviewed" } }),
    prisma.saturationMetric.findMany({
      where: { iscRatio: { not: null } },
      select: { iscRatio: true, sermon: { select: { year: true } } },
    }),
  ]);

  const axes = RADAR_AXES.map(({ axis, field }) => {
    const { value, n } = average(rows, field);
    return { axis, value: Number(value.toFixed(2)), n };
  });

  // Forças/oportunidades: campos específicos (não agregados), com n mínimo.
  // A média agora é família-consciente (mean_present): 0=ausente fica FORA da
  // média — presença e intensidade são reportadas separadamente.
  // G3 — score baixo NÃO vira oportunidade automaticamente:
  //  · família RISK fica fora (risco 0 é resultado POSITIVO);
  //  · campos condicionais de crítica ficam fora (null-dominantes por design);
  //  · oportunidade exige RECORRÊNCIA no corpus (n mínimo mais alto) — ausência
  //    em poucas pregações não é lacuna do corpus. Com mean_present, o sinal de
  //    oportunidade é PRESENÇA BAIXA (tema raramente presente entre as avaliadas),
  //    não média baixa — só para famílias de presença/aplicabilidade.
  const CRITIQUE_CONDITIONAL = new Set([
    "contextualCritiqueIntensityScore",
    "biblicalGroundingOfCritiqueScore",
    "reconstructionAfterCritiqueScore",
    "activationAfterCritiqueScore",
  ]);
  const specific = SCORE_FIELDS.filter((f) => !AGGREGATE_FIELDS.has(f.field));
  const eligible = specific.filter((f) => f.family !== "risk" && !CRITIQUE_CONDITIONAL.has(f.field));
  const rankedAll: (RankedField & { presenceBased: boolean })[] = eligible.map((f) => {
    const a = average(rows, f.field);
    return {
      label: f.label,
      value: Number(a.value.toFixed(2)),
      n: a.n,
      present: a.presentCount,
      coded: a.codedCount,
      presenceBased: a.family === "presence" || a.family === "applicability",
    };
  });
  const strengths = rankedAll
    .filter((r) => r.n >= Math.min(3, rows.length) && r.n > 0)
    .sort((a, b) => b.value - a.value)
    .slice(0, 6)
    .map(({ presenceBased: _p, ...r }) => r);
  const minRecurrence = Math.min(Math.max(3, Math.ceil(rows.length * 0.3)), rows.length);
  const opportunities = rankedAll
    .filter((r) => r.presenceBased && r.coded >= minRecurrence)
    .sort((a, b) => a.present / a.coded - b.present / b.coded || a.value - b.value)
    .slice(0, 6)
    .map(({ presenceBased: _p, ...r }) => r);

  const funnel = MATURITY_FUNNEL.map(({ label, field }) => {
    const a = average(rows, field);
    return { label, value: Number(a.value.toFixed(2)), n: a.n, present: a.presentCount, coded: a.codedCount };
  });

  const iscMap = new Map<number, { sum: number; n: number }>();
  for (const r of satRows) {
    const y = r.sermon.year;
    if (!y || r.iscRatio == null) continue;
    const acc = iscMap.get(y) ?? { sum: 0, n: 0 };
    acc.sum += r.iscRatio;
    acc.n += 1;
    iscMap.set(y, acc);
  }
  const iscByYear = [...iscMap.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([year, { sum, n }]) => ({ year, isc: Number((sum / n).toFixed(1)), n }));

  const seriesMap = new Map<string, CodedSermon[]>();
  for (const r of rows) {
    if (!r.series) continue;
    const list = seriesMap.get(r.series) ?? [];
    list.push(r);
    seriesMap.set(r.series, list);
  }
  const bySeries = [...seriesMap.entries()]
    .map(([series, list]) => {
      const o = average(list, "orthodoxyScore");
      const p = average(list, "orthopraxyScore");
      return {
        series,
        n: list.length,
        orthodoxy: o.n > 0 ? Number(o.value.toFixed(2)) : null,
        orthopraxy: p.n > 0 ? Number(p.value.toFixed(2)) : null,
      };
    })
    .sort((a, b) => b.n - a.n);

  // Doutrinas (Eixo 2): média, n e centralidade (score >= 4)
  const doctrineFields = SCORE_FIELDS.filter(
    (f) => f.axis === "2. Ortodoxia" && f.field !== "orthodoxyScore"
  );
  const doctrines = doctrineFields
    .map((f) => {
      const a = average(rows, f.field);
      const central = rows.filter((r) => {
        const s = (r.scores as unknown as Record<string, number | null>)[f.field];
        return s !== null && s !== undefined && s >= 4;
      }).length;
      return { label: f.label, avg: Number(a.value.toFixed(2)), n: a.n, present: a.presentCount, coded: a.codedCount, central };
    })
    .filter((r) => r.coded > 0)
    .sort((a, b) => b.present / b.coded - a.present / a.coded || b.avg - a.avg);

  // Confiabilidade IA×revisor: revisadas com snapshot, comparação por eixo
  const reviewedWithSnapshot = await prisma.sermonAnalysis.findMany({
    where: { analysisStatus: "reviewed", aiScoresJson: { not: null } },
    select: { sermonId: true, aiScoresJson: true, sermon: { select: { scores: true } } },
  });
  // G2 — nada de "confiabilidade" estatística com amostra insuficiente.
  const reliabilityStatus: ReportData["reliabilityStatus"] =
    reviewedWithSnapshot.length < 10 ? "amostra_insuficiente" : reviewedWithSnapshot.length < 20 ? "preliminar" : "ok";
  let reliability: ReportData["reliability"] = null;
  if (reviewedWithSnapshot.length >= 10) {
    const axisFields = new Map<string, string[]>();
    for (const f of SCORE_FIELDS) {
      const list = axisFields.get(f.axis) ?? [];
      list.push(f.field);
      axisFields.set(f.axis, list);
    }
    reliability = [...axisFields.entries()].map(([axis, fields]) => {
      let exact = 0, adjacent = 0, n = 0;
      for (const row of reviewedWithSnapshot) {
        const ai = JSON.parse(row.aiScoresJson!) as Record<string, number | null>;
        const final = row.sermon.scores as unknown as Record<string, number | null> | null;
        if (!final) continue;
        for (const f of fields) {
          const a = ai[f], b = final[f];
          if (a == null || b == null) continue;
          n++;
          if (a === b) { exact++; adjacent++; }
          else if (Math.abs(a - b) <= 1) adjacent++;
        }
      }
      return {
        axis,
        exact: n > 0 ? Number(((exact / n) * 100).toFixed(0)) : 0,
        adjacent: n > 0 ? Number(((adjacent / n) * 100).toFixed(0)) : 0,
        n,
      };
    }).filter((r) => r.n > 0);
  }

  // G1 — cobertura honesta: piloto (1–9 revisadas) · preliminar (10–49) ·
  // parcial (50+ mas corpus incompleto) · final (100% revisado).
  const coverage = coverageLevel(reviewed, sermons);

  return {
    generatedAt: new Date().toISOString().slice(0, 16).replace("T", " "),
    mode: preliminary ? "preliminar" : "final",
    coverage,
    reliabilityStatus,
    totals: { sermons, coded, reviewed, used: rows.length },
    pipeline: pipelineBreakdown(rows),
    axes,
    strengths,
    opportunities,
    funnel,
    iscByYear,
    bySeries,
    doctrines,
    reliability,
  };
}

const LIMITATIONS = `## Limitações declaradas (fixas)

- Transcrições automáticas do YouTube (sem pontuação; possíveis erros de reconhecimento);
- Datas parcialmente estimadas por interpolação;
- Ausência de timestamps (evidência textual, não temporal);
- A análise mede o **púlpito dominical**, não toda a vida formativa da igreja (grupos, aconselhamento e cursos não estão no corpus);
- Não há dados de engajamento da congregação neste corpus;
- Codificação por IA revisada por humano — não é juízo pastoral automático;
- Codebook versão 1.`;

export function buildMarkdown(d: ReportData): string {
  const denom = `${d.totals.used} pregações ${d.mode === "final" ? "revisadas" : "codificadas (PRELIMINAR)"} de ${d.totals.sermons}`;
  // G1 — o rótulo de cobertura manda: "final" só com o corpus inteiro revisado.
  const coverageWarning =
    d.coverage !== "final"
      ? `\n> **COBERTURA: ${COVERAGE_LABELS[d.coverage]}.** As médias abaixo descrevem apenas as pregações já processadas — NÃO generalize para o púlpito como um todo nem cite ao presbitério como resultado final.\n`
      : "";
  const modeWarning =
    d.mode === "preliminar"
      ? `\n> **ATENÇÃO — BASE PRELIMINAR.** Inclui codificação por IA ainda não revisada por humano.\n`
      : "";
  const lines: string[] = [
    `# Resumo Executivo — Dashboard de Saúde Teológica e Formação Pastoral`,
    ``,
    `**A Casa da Rocha** · gerado em ${d.generatedAt} · cobertura: **${COVERAGE_LABELS[d.coverage]}** · base: ${denom} (${d.totals.reviewed} revisadas · ${d.totals.coded} aguardando revisão)`,
    `Pipeline de codificação: ${[d.pipeline.v3 > 0 ? `v3 multi-etapas ×${d.pipeline.v3}` : null, d.pipeline.v1 > 0 ? `v1 chamada única ×${d.pipeline.v1}` : null, d.pipeline.other > 0 ? `outras versões ×${d.pipeline.other}` : null].filter(Boolean).join(" · ") || "—"}${d.pipeline.mixed ? " — **CORPUS MISTO**: versões usam prompts/réguas diferentes; compare com cautela" : ""}.`,
    coverageWarning,
    modeWarning,
    `> Linguagem metodológica: este relatório descreve **ênfases observadas** e **hipóteses de oportunidade formativa**. Não julga intenção, não acusa e não conclui além dos dados. Toda recomendação é **trilha complementar**, nunca mudança do púlpito.`,
    ``,
    `## Radar dos eixos (score médio 0–5)`,
    ``,
    `| Eixo | Média | n |`,
    `|---|---|---|`,
    ...d.axes.map((a) => `| ${a.axis} | ${a.n > 0 ? a.value.toFixed(2) : "—"} | ${a.n} |`),
    ``,
    `_Eixos agregados (ortodoxia, ortopraxia, espiritualidade, saúde pastoral, saúde bíblica) usam o holístico da IA; eixos temáticos usam a média entre pregações onde o tema está presente (n = presenças). Ausência do tema não entra na média._`,
    ``,
    `## Principais forças observadas`,
    ``,
    ...d.strengths.map(
      (s, i) => `${i + 1}. **${s.label}** — média entre presentes ${s.value.toFixed(2)} (presente em ${s.present} de ${s.coded} avaliadas)`
    ),
    ``,
    `## Oportunidades de formação (hipóteses a validar)`,
    ``,
    ...(d.opportunities.length > 0
      ? d.opportunities.map(
          (s, i) =>
            `${i + 1}. **${s.label}** — presença baixa nos dados codificados: presente em ${s.present} de ${s.coded} avaliadas${s.n > 0 ? ` (média entre presentes ${s.value.toFixed(2)})` : ""} — HIPÓTESE candidata a trilha complementar`
        )
      : [`_Amostra ainda insuficiente para hipóteses recorrentes de oportunidade._`]),
    ``,
    `_Regras: campos de RISCO ficam fora desta lista (risco baixo é resultado positivo, não lacuna); campos condicionais de crítica são avaliados à parte; só entram temas com recorrência mínima no corpus — ausência em poucas pregações não é lacuna. O sinal de oportunidade é presença baixa (o tema raramente aparece), não média baixa: a média é calculada só entre pregações onde o tema está presente (0 = ausente fica fora). Tema não pertinente a uma mensagem não é deficiência dela._`,
    ``,
    `## Funil de maturidade (Eixo 8)`,
    ``,
    `| Estágio | Média entre presentes | Presente em |`,
    `|---|---|---|`,
    ...d.funnel.map((f) => `| ${f.label} | ${f.n > 0 ? f.value.toFixed(2) : "—"} | ${f.present} de ${f.coded} |`),
    ``,
    `## Sinalizador lexical de crítica religiosa por ano (métrica lexical)`,
    ``,
    `| Ano | Sinal médio | n |`,
    `|---|---|---|`,
    ...d.iscByYear.map((r) => `| ${r.year} | ${r.isc}% | ${r.n} |`),
    ``,
    `_Sinal = menções de crítica ao sistema / menções do Evangelho × 100. Vocabulário lexical preliminar — não mede intenção, tom nem fundamentação._`,
    ``,
    `## Doutrinas (Eixo 2 — presença, média e centralidade)`,
    ``,
    `| Doutrina | Presente em | Média entre presentes | Central (score ≥4) |`,
    `|---|---|---|---|`,
    ...d.doctrines.map((r) => `| ${r.label} | ${r.present} de ${r.coded} | ${r.n > 0 ? r.avg.toFixed(2) : "—"} | ${r.central} |`),
    ``,
    `_Presença, centralidade e densidade são medidas separadas (METHODOLOGY §1): "presente em" conta pregações com score ≥1; a média é calculada só entre elas (ausência não rebaixa média); centralidade = nº de pregações onde a doutrina é eixo forte/central, sempre com evidência textual._`,
    ``,
    `## Por série (ortodoxia × ortopraxia médias)`,
    ``,
    `| Série | Codificadas | Ortodoxia | Ortopraxia |`,
    `|---|---|---|---|`,
    ...d.bySeries.map(
      (s) => `| ${s.series} | ${s.n} | ${s.orthodoxy ?? "—"} | ${s.orthopraxy ?? "—"} |`
    ),
    ``,
  ];
  if (d.reliabilityStatus === "amostra_insuficiente") {
    lines.push(
      `## Confiabilidade do método`,
      ``,
      `_Amostra insuficiente (${d.totals.reviewed} revisadas; mínimo 10) — nenhuma métrica de concordância é exibida para evitar falsa precisão._`,
      ``
    );
  } else if (d.reliability && d.reliability.length > 0) {
    lines.push(
      `## Confiabilidade do método (concordância IA × revisor${d.reliabilityStatus === "preliminar" ? " — PRELIMINAR, 10–19 revisadas" : ", com ressalvas"})`,
      ``,
      `| Eixo | Concordância exata | Concordância adjacente (±1) | comparações |`,
      `|---|---|---|---|`,
      ...d.reliability.map((r) => `| ${r.axis} | ${r.exact}% | ${r.adjacent}% | ${r.n} |`),
      ``,
      `_Comparação entre os scores originais da IA e os scores finais após revisão humana. Ressalva: aprovar sem alterar scores NÃO equivale a codificação humana independente — a concordância aqui tende a superestimar a confiabilidade real._`,
      ``
    );
  }
  lines.push(LIMITATIONS, ``, `---`, ``, `_Todo dado deste relatório é auditável no dashboard (página Evidências): cada score relevante está ancorado em trecho literal da transcrição, com link para a pregação e o vídeo original._`);
  return lines.join("\n");
}
