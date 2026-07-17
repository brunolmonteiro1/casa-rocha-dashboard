import Link from "next/link";
import { notFound } from "next/navigation";
import Badge from "@/components/Badge";
import { Card, StatTile } from "@/components/Card";
import RecodePanel from "@/components/sermon/RecodePanel";
import SermonPipelineTabs, { type PipelineTabsData } from "@/components/sermon/SermonPipelineTabs";
import { deriveAllAxisPanels } from "@/lib/coding/derived-scores";
import { detectReferencesInText } from "@/lib/biblical-references";
import { prisma } from "@/lib/db";
import { SCORE_FIELD_NAMES } from "@/lib/coding/score-fields";

export const dynamic = "force-dynamic";

function safeParse(s: string | null | undefined): Record<string, unknown> | null {
  if (!s) return null;
  try {
    return JSON.parse(s);
  } catch {
    return null;
  }
}

// Monta os dados das abas do pipeline (run atual). null = pregação sem run v3.
async function loadPipelineTabs(sermonId: string, transcript: string): Promise<PipelineTabsData | null> {
  const run = await prisma.analysisRun.findFirst({
    where: { sermonId, isCurrent: true },
    include: { structure: true, interpretation: true, formative: true },
  });
  if (!run || !run.formative) return null;

  const [evidence, allRuns, allAttempts, scoresRow, analysis] = await Promise.all([
    prisma.sermonEvidence.findMany({
      where: { analysisRunId: run.id },
      orderBy: { evidenceStartIndex: "asc" },
      select: { id: true, scoreField: true, scoreValue: true, evidenceQuote: true, analyticalComment: true, evidenceStartIndex: true, evidenceEndIndex: true },
    }),
    prisma.analysisRun.findMany({
      where: { sermonId },
      orderBy: { createdAt: "desc" },
      select: { id: true, status: true, isCurrent: true, pipelineVersion: true, totalTokens: true, totalCostUsd: true, createdAt: true, modelConfigurationJson: true },
    }),
    // Histórico completo da pregação (todos os runs + tentativas avulsas v1/auditorias)
    prisma.codingAttempt.findMany({
      where: { sermonId },
      orderBy: { createdAt: "asc" },
      select: { id: true, attemptType: true, status: true, model: true, createdAt: true, analysisRunId: true, openrouterMetaJson: true },
    }),
    prisma.sermonScores.findUnique({ where: { sermonId } }),
    prisma.sermonAnalysis.findUnique({ where: { sermonId }, select: { scoreMetadataJson: true } }),
  ]);

  // Tokens/custo por chamada real, extraídos do meta do OpenRouter (H1/A3).
  const attemptViews = allAttempts.map((a) => {
    const meta = safeParse(a.openrouterMetaJson) as { total_tokens?: number; prompt_tokens?: number; completion_tokens?: number; cost?: number } | null;
    const tokens = meta ? meta.total_tokens ?? (meta.prompt_tokens ?? 0) + (meta.completion_tokens ?? 0) : null;
    return {
      id: a.id,
      attemptType: a.attemptType,
      status: a.status,
      model: a.model,
      createdAt: a.createdAt.toISOString(),
      analysisRunId: a.analysisRunId,
      tokens: tokens || null,
      costUsd: meta?.cost ?? null,
    };
  });
  const runGroups = allRuns.map((r) => {
    let defaultModelName: string | null = null;
    try {
      defaultModelName = (JSON.parse(r.modelConfigurationJson ?? "{}") as { default?: string }).default ?? null;
    } catch { /* sem modelo legível */ }
    return {
      runId: r.id,
      isCurrent: r.isCurrent,
      status: r.status,
      pipelineVersion: r.pipelineVersion,
      model: defaultModelName,
      totalTokens: r.totalTokens,
      totalCostUsd: r.totalCostUsd,
      createdAt: r.createdAt.toISOString(),
      attempts: attemptViews.filter((a) => a.analysisRunId === r.id),
    };
  });
  const looseAttempts = attemptViews.filter((a) => !a.analysisRunId).reverse();
  const attempts = attemptViews.filter((a) => a.analysisRunId === run.id).reverse();

  const scores: Record<string, number | null> = {};
  const rec = (scoresRow ?? {}) as Record<string, unknown>;
  for (const f of SCORE_FIELD_NAMES) scores[f] = typeof rec[f] === "number" ? (rec[f] as number) : null;

  const auditAttempt = attempts.find((a) => a.attemptType === "AUDIT" && a.status === "SUCCESS");
  const auditJson = auditAttempt
    ? safeParse(
        (await prisma.codingAttempt.findUnique({ where: { id: auditAttempt.id }, select: { evidenceValidationJson: true } }))?.evidenceValidationJson
      )
    : null;

  return {
    runId: run.id,
    pipelineVersion: run.pipelineVersion,
    status: run.status,
    currentStage: run.currentStage,
    totalTokens: run.totalTokens,
    totalCostUsd: run.totalCostUsd,
    structure: safeParse(run.structure?.structureJson),
    anchors: (safeParse(run.structure?.anchorsLocatedJson) as unknown as PipelineTabsData["anchors"]) ?? null,
    hermeneutics: safeParse(run.interpretation?.hermeneuticsJson),
    argumentation: safeParse(run.interpretation?.argumentationJson),
    homiletics: safeParse(run.interpretation?.homileticsJson),
    formation: safeParse(run.formative.formationJson),
    categorical: safeParse(run.formative.categoricalFieldsJson),
    gapAnalysis: safeParse(run.formative.gapAnalysisJson),
    scoreMetadata: safeParse(analysis?.scoreMetadataJson),
    scores,
    derivedPanels: deriveAllAxisPanels(scores),
    evidence: evidence.map((e) => ({
      id: e.id,
      scoreField: e.scoreField,
      scoreValue: e.scoreValue,
      quote: e.evidenceQuote,
      comment: e.analyticalComment,
      startIndex: e.evidenceStartIndex,
      endIndex: e.evidenceEndIndex,
    })),
    audit: auditJson,
    attempts,
    runGroups,
    looseAttempts,
    transcript,
  };
}

export default async function SermonPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const sermon = await prisma.sermon.findUnique({
    where: { id },
    include: {
      references: { orderBy: { startIndex: "asc" } },
      lexical: { where: { term: null }, orderBy: { densityPer10k: "desc" } },
      saturation: true,
      evidence: { where: { analysisMethod: "dictionary" }, orderBy: { evidenceStartIndex: "asc" } },
      analysis: true,
      attempts: { orderBy: { createdAt: "desc" }, take: 10 },
    },
  });
  if (!sermon) notFound();

  const pipelineTabs = await loadPipelineTabs(sermon.id, sermon.transcriptText);

  const ATTEMPT_STATUS: Record<string, string> = {
    SUCCESS: "sucesso",
    FAILED_JSON: "falha de JSON",
    FAILED_SCHEMA: "falha de schema",
    FAILED_VALIDATION: "regra violada",
    FAILED_EVIDENCE_LOCATION: "evidência não localizada",
    FAILED_OPENROUTER: "falha no provedor",
  };

  const refSummary = new Map<string, number>();
  for (const r of sermon.references) refSummary.set(r.book, (refSummary.get(r.book) ?? 0) + 1);
  const topRefs = [...refSummary.entries()].sort((a, b) => b[1] - a[1]);

  // F (plano v4) — fontes DISTINTAS: detector regex × referências citadas pela
  // IA (Etapa A). Nunca substituímos um pelo outro; divergência fica visível.
  let aiOnlyBooks: string[] = [];
  if (pipelineTabs?.structure) {
    const units = Array.isArray(pipelineTabs.structure.discourseUnits)
      ? (pipelineTabs.structure.discourseUnits as { scriptureReferences?: string[] }[])
      : [];
    const joined = units.flatMap((u) => u.scriptureReferences ?? []).join(" ; ");
    const aiBooks = [...new Set(detectReferencesInText(joined).map((r) => r.book))];
    aiOnlyBooks = aiBooks.filter((b) => !refSummary.has(b));
  }

  const THEME_LABELS: Record<string, string> = {
    cruz_soteriologia: "Cruz / Soteriologia",
    cristologia_trindade: "Cristologia / Trindade",
    critica_ao_sistema: "Crítica ao sistema",
    santificacao_maturidade: "Santificação",
    servico_diaconia: "Serviço / Diaconia",
    ortopraxia_pratica: "Ortopraxia prática",
    espiritualidade: "Espiritualidade",
    missao_presenca_publica: "Missão",
  };

  return (
    <div className="space-y-5">
      <div>
        <Link href="/sermons" className="text-sm text-secondary underline">← acervo</Link>
        <h1 className="text-xl font-semibold tracking-tight mt-1">{sermon.title}</h1>
        <div className="mt-2 flex flex-wrap gap-2 items-center text-sm text-secondary">
          {sermon.series && (
            <Link href={`/sermons?series=${encodeURIComponent(sermon.series)}`} className="underline">
              {sermon.series}
            </Link>
          )}
          {sermon.dateEstimated && (
            <span>
              {new Date(sermon.dateEstimated).toISOString().slice(0, 10)}{" "}
              <Badge kind="estimada" text={`data ${sermon.dateConfidence?.toLowerCase() === "alta" ? "estimada · confiança alta" : "estimada"}`} />
            </span>
          )}
          {sermon.durationRaw && <span>{sermon.durationRaw}</span>}
          {sermon.youtubeUrl && (
            <a href={sermon.youtubeUrl} target="_blank" rel="noopener noreferrer" className="underline">
              abrir vídeo ↗
            </a>
          )}
          <Badge kind={sermon.analysis?.analysisStatus === "reviewed" ? "reviewed" : sermon.analysis?.analysisStatus === "ai_coded" ? "ai_coded" : "lexical"} />
          {sermon.metadataConflict && <Badge kind="conflito" text={sermon.metadataConflict} />}
        </div>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <StatTile label="palavras na transcrição" value={sermon.transcriptWordCount.toLocaleString("pt-BR")} />
        <StatTile label="referências bíblicas detectadas" value={sermon.references.length} hint="motor regex — determinístico" />
        <StatTile
          label="sinal lexical de crítica"
          value={sermon.saturation?.iscRatio != null ? `${sermon.saturation.iscRatio.toFixed(1)}%` : "n/c"}
          hint={sermon.saturation ? `${sermon.saturation.criticRawCount} crítica / ${sermon.saturation.gospelRawCount} evangelho` : undefined}
        />
        <div className="rounded-xl border border-hairline bg-surface p-4">
          <div className="mt-1">{sermon.saturation?.saturationLabel && <Badge kind={sermon.saturation.saturationLabel} />}</div>
          <div className="text-sm text-secondary mt-2">rótulo do sinal lexical de crítica</div>
          <div className="text-[11px] text-muted mt-1">vocabulário lexical — não mede intenção</div>
        </div>
      </div>

      <div className="grid md:grid-cols-2 gap-4">
        <Card title="Livros bíblicos citados (detecção automática)">
          {topRefs.length === 0 ? (
            <p className="text-sm text-muted">Nenhuma referência com capítulo detectada.</p>
          ) : (
            <ul className="text-sm space-y-1">
              {topRefs.map(([book, n]) => (
                <li key={book} className="flex justify-between border-b border-hairline last:border-0 py-1">
                  <span>{book}</span>
                  <span className="text-secondary">{n}×</span>
                </li>
              ))}
            </ul>
          )}
          {aiOnlyBooks.length > 0 && (
            <p className="mt-2 text-[11px] text-amber-800 border-t border-hairline pt-2">
              ⚠ Divergência entre fontes: a análise por IA (Etapa A) citou também{" "}
              <strong>{aiOnlyBooks.join(", ")}</strong>, não captado(s) pelo detector determinístico
              (referência sem capítulo, número falado fora do padrão ou erro de transcrição).
              As duas fontes são independentes — nenhuma substitui a outra; confira na transcrição.
            </p>
          )}
        </Card>
        <Card title="Densidade lexical por tema (por 10.000 palavras)" footnote="Frequência de vocabulário — não é score teológico.">
          <ul className="text-sm space-y-1">
            {sermon.lexical.map((m) => (
              <li key={m.id} className="flex items-center gap-2 py-1 border-b border-hairline last:border-0">
                <span className="flex-1">{THEME_LABELS[m.theme] ?? m.theme}</span>
                <div className="w-40 h-2 rounded bg-background overflow-hidden">
                  <div
                    className="h-full rounded"
                    style={{
                      width: `${Math.min(100, (m.densityPer10k / 250) * 100)}%`,
                      background: "var(--series-1)",
                    }}
                  />
                </div>
                <span className="text-secondary w-16 text-right">{m.densityPer10k.toFixed(1)}</span>
              </li>
            ))}
          </ul>
        </Card>
      </div>

      <RecodePanel sermonId={sermon.id} analysisStatus={sermon.analysis?.analysisStatus ?? null} />

      {pipelineTabs ? (
        <SermonPipelineTabs data={pipelineTabs} />
      ) : sermon.analysis?.analysisStatus === "ai_coded" || sermon.analysis?.analysisStatus === "reviewed" ? (
        <Card title="Análise metodologia v1">
          <p className="text-sm text-secondary">
            Esta pregação foi codificada pelo fluxo de chamada única (v1). Para ver a reconstrução
            estrutural, hermenêutica, homilética e o painel de famílias de score, recodifique-a pelo
            pipeline multi-etapas em <Link href="/coding" className="underline">/coding</Link>.
          </p>
        </Card>
      ) : null}

      {sermon.evidence.length > 0 && (
        <Card
          title="Trechos com vocabulário de crítica ao sistema (snippets automáticos)"
          footnote="Selecionados por dicionário para auditoria do ISC — o sentido real depende de leitura no contexto (camadas 2–3)."
        >
          <ul className="space-y-3">
            {sermon.evidence.map((e) => (
              <li key={e.id} className="text-sm border-l-2 pl-3" style={{ borderColor: "var(--series-1)" }}>
                <p className="text-secondary">“{e.evidenceQuote}”</p>
                <p className="text-[11px] text-muted mt-1">
                  termo: <strong>{e.keywordMatched}</strong> · método: dicionário · confiança: {e.confidence}
                </p>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {sermon.attempts.length > 0 && (
        // âncora usada pela página de Evidências para chegar ao histórico do run
        <Card id="historico" title="Histórico de tentativas de IA" footnote="Toda tentativa fica registrada e não é sobrescrita (auditoria). Clique para ver a resposta completa.">
          <ul className="text-sm space-y-1">
            {sermon.attempts.map((at) => (
              <li key={at.id} className="flex items-center gap-2 border-b border-hairline last:border-0 py-1">
                <span>{at.status === "SUCCESS" ? "✅" : "❌"}</span>
                <Link href={`/coding/attempts/${at.id}`} className="hover:underline flex-1">
                  {ATTEMPT_STATUS[at.status] ?? at.status}
                  <span className="text-muted"> · {at.attemptType.toLowerCase()}</span>
                </Link>
                <span className="text-xs text-muted font-mono">{at.model}</span>
                <span className="text-xs text-muted">{new Date(at.createdAt).toISOString().slice(0, 16).replace("T", " ")}</span>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <Card title="Transcrição completa">
        <div className="max-h-[32rem] overflow-y-auto whitespace-pre-wrap text-sm leading-6 text-secondary">
          {sermon.transcriptText}
        </div>
      </Card>
    </div>
  );
}
