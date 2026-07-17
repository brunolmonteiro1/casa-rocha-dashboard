// Dashboard de qualidade homilética (ROADMAP: /dashboard/homiletica).
// Consome os campos de QUALIDADE da Etapa B do pipeline v3 (INTERPRETATION_QUALITY_FIELDS,
// até aqui órfãos de agregação) + os campos de qualidade do Eixo 1. Família QUALITY:
// null = não aplicável/não avaliado (nunca vira 0); média sobre não-null. Os campos da
// Etapa B só existem em análises v3 — pregações v1 não pontuam aqui (n mostra isso).

import Link from "next/link";
import { Card } from "@/components/Card";
import CodedBanner from "@/components/CodedBanner";
import PipelineVersionBadge from "@/components/PipelineVersionBadge";
import { average, getCodedScores, pipelineBreakdown, type CodedSermon } from "@/lib/aggregates";
import { INTERPRETATION_QUALITY_FIELDS, SCORE_FIELDS } from "@/lib/coding/score-fields";
import { prisma } from "@/lib/db";

export const dynamic = "force-dynamic";

// Campos exibidos: qualidade do Eixo 1 (existem também no v1) + qualidade da Etapa B (só v3).
const AXIS1_QUALITY = SCORE_FIELDS.filter((f) => f.axis === "1. Bíblia e homilética" && f.family === "quality");
const STAGE_B_FIELDS = INTERPRETATION_QUALITY_FIELDS;

function distribution(rows: CodedSermon[], field: string): number[] {
  // contagem por score 1–5 (qualidade não tem 0)
  const dist = [0, 0, 0, 0, 0];
  for (const r of rows) {
    const v = (r.scores as unknown as Record<string, number | null>)[field];
    if (v != null && v >= 1 && v <= 5) dist[v - 1]++;
  }
  return dist;
}

function FieldRow({
  label,
  rows,
  field,
}: {
  label: string;
  rows: CodedSermon[];
  field: string;
}) {
  const a = average(rows, field);
  const dist = distribution(rows, field);
  const sermonsWithScore = rows
    .map((r) => ({
      id: r.id,
      title: r.title,
      year: r.year,
      score: (r.scores as unknown as Record<string, number | null>)[field] ?? null,
    }))
    .filter((s): s is typeof s & { score: number } => s.score != null)
    .sort((x, y) => y.score - x.score);

  return (
    <div className="rounded-xl border border-hairline bg-surface p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="text-sm font-medium">{label}</span>
        <span className="text-sm text-secondary tabular-nums">
          {a.n > 0 ? <strong>{a.value.toFixed(2)}</strong> : "—"}{" "}
          <span className="text-muted text-xs">(n={a.n} avaliadas)</span>
        </span>
      </div>
      <div className="flex items-end gap-1 h-12 mt-2">
        {dist.map((count, i) => {
          const max = Math.max(1, ...dist);
          return (
            <div key={i} className="flex-1 flex flex-col items-center gap-0.5" title={`score ${i + 1}: ${count} pregações`}>
              <div
                className="w-full rounded-t"
                style={{ height: `${(count / max) * 100}%`, minHeight: count > 0 ? 3 : 0, background: "var(--series-1)" }}
              />
              <span className="text-[10px] text-muted">{i + 1}</span>
            </div>
          );
        })}
      </div>
      {sermonsWithScore.length > 0 && (
        <details className="mt-2">
          <summary className="text-xs text-muted cursor-pointer">
            drill-down: {sermonsWithScore.length} pregações avaliadas
          </summary>
          <ul className="mt-1 text-xs space-y-0.5 max-h-48 overflow-y-auto">
            {sermonsWithScore.map((s) => (
              <li key={s.id} className="flex justify-between gap-2 border-b border-hairline last:border-0 py-0.5">
                <Link href={`/sermons/${s.id}`} className="underline truncate">
                  {s.title}
                </Link>
                <span className="tabular-nums text-secondary shrink-0">
                  {s.score} <span className="text-muted">· {s.year ?? "—"}</span>
                </span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

export default async function HomileticaPage({
  searchParams,
}: {
  searchParams: Promise<{ year?: string; series?: string; reviewed?: string }>;
}) {
  const { year, series, reviewed } = await searchParams;
  const onlyReviewed = reviewed === "1";

  const [rows, total, codedCount, reviewedCount, allYears, allSeries] = await Promise.all([
    getCodedScores({ onlyReviewed, year: year ? Number(year) : undefined, series: series || undefined }),
    prisma.sermon.count({ where: { isSermon: true } }),
    prisma.sermonAnalysis.count({ where: { analysisStatus: "ai_coded" } }),
    prisma.sermonAnalysis.count({ where: { analysisStatus: "reviewed" } }),
    prisma.sermon.groupBy({ by: ["year"], where: { isSermon: true, year: { not: null } }, orderBy: { year: "asc" } }),
    prisma.sermon.groupBy({ by: ["series"], where: { isSermon: true, series: { not: null } }, orderBy: { series: "asc" } }),
  ]);

  const breakdown = pipelineBreakdown(rows);

  return (
    <div className="space-y-5">
      <div className="flex items-baseline justify-between flex-wrap gap-2">
        <h1 className="text-xl font-semibold tracking-tight">Homilética — qualidade da pregação</h1>
        <div className="flex items-center gap-2 flex-wrap">
          <PipelineVersionBadge breakdown={breakdown} />
          <CodedBanner coded={codedCount} reviewed={reviewedCount} total={total} onlyReviewed={onlyReviewed} />
        </div>
      </div>

      <p className="text-sm text-secondary max-w-3xl">
        Scores de <strong>qualidade</strong> (1–5, null = não avaliado — nunca vira 0): como o texto é
        exposto, como o argumento se sustenta e como o sermão se move. Mede a forma da pregação, não a
        pessoa do pregador. Todo número permite drill-down até a pregação.
      </p>

      <form method="get" className="flex flex-wrap gap-2 items-center text-sm">
        <select name="year" defaultValue={year ?? ""} className="rounded-lg border border-hairline bg-surface px-2 py-1.5">
          <option value="">Todos os anos</option>
          {allYears.map((r) => <option key={r.year} value={String(r.year)}>{r.year}</option>)}
        </select>
        <select name="series" defaultValue={series ?? ""} className="rounded-lg border border-hairline bg-surface px-2 py-1.5 max-w-64">
          <option value="">Todas as séries</option>
          {allSeries.map((r) => <option key={r.series} value={r.series as string}>{r.series}</option>)}
        </select>
        <label className="flex items-center gap-1 text-xs text-secondary">
          <input type="checkbox" name="reviewed" value="1" defaultChecked={onlyReviewed} />
          só revisadas (percentuais finais)
        </label>
        <button className="rounded-lg bg-foreground text-background px-3 py-1.5 text-sm">Filtrar</button>
        {(year || series || reviewed) && <Link href="/dashboard/homiletica" className="underline text-secondary">limpar</Link>}
      </form>

      {rows.length > 0 && (
        <>
          <Card
            title="Eixo 1 — Bíblia e homilética (disponível em v1 e v3)"
            footnote="Qualidade avaliada por pregação: exposição do texto no contexto, leitura cristocêntrica e aplicação bíblica."
          >
            <div className="grid md:grid-cols-3 gap-3">
              {AXIS1_QUALITY.map((f) => (
                <FieldRow key={f.field} label={f.label} rows={rows} field={f.field} />
              ))}
            </div>
          </Card>

          <Card
            title="Etapa B do pipeline v3 — hermenêutica e arquitetura do sermão"
            footnote={`Estes campos são produzidos SOMENTE pela Etapa B (interpretação) do pipeline v3 multi-etapas — pregações codificadas no fluxo v1 não pontuam aqui e ficam fora do n. No filtro atual: ${breakdown.v3} análises v3 e ${breakdown.v1} v1.`}
          >
            <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-3">
              {STAGE_B_FIELDS.map((f) => (
                <FieldRow key={f.field} label={f.label} rows={rows} field={f.field} />
              ))}
            </div>
          </Card>
        </>
      )}
    </div>
  );
}
