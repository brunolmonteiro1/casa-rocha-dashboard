import { notFound } from "next/navigation";
import ReviewForm, { type ReviewIntegrity, type StageAuditSummary } from "@/components/coding/ReviewForm";
import AuditButton from "@/components/coding/AuditButton";
import { prisma } from "@/lib/db";
import { INTERPRETATION_QUALITY_FIELDS, SCORE_FIELD_NAMES } from "@/lib/coding/score-fields";

export const dynamic = "force-dynamic";

const INTERP_FIELDS = new Set(INTERPRETATION_QUALITY_FIELDS.map((q) => q.field));

export default async function ReviewPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  // Run v3 atual (se existir): a revisão trabalha SEMPRE sobre ele.
  const currentRun = await prisma.analysisRun.findFirst({
    where: { sermonId: id, isCurrent: true },
    select: {
      id: true,
      status: true,
      totalTokens: true,
      totalCostUsd: true,
      formative: { select: { categoricalFieldsJson: true } },
    },
  });

  const sermon = await prisma.sermon.findUnique({
    where: { id },
    include: {
      analysis: true,
      scores: true,
      evidence: {
        // v3: evidências do run atual + ajustes humanos; sem run: fluxo v1 completo.
        where: currentRun
          ? { OR: [{ analysisRunId: currentRun.id }, { analysisMethod: "human_review" }] }
          : { analysisMethod: { in: ["ai_coding", "ai_repair", "ai_pipeline", "human_review"] } },
        orderBy: { evidenceStartIndex: "asc" },
      },
    },
  });
  if (!sermon || !sermon.analysis) notFound();

  // próxima da fila (para navegação)
  const next = await prisma.sermonAnalysis.findFirst({
    where: { analysisStatus: "ai_coded", sermonId: { not: id } },
    select: { sermonId: true },
    orderBy: { aiCodedAt: "asc" },
  });

  const scores: Record<string, number | null> = {};
  if (sermon.scores) {
    for (const [k, v] of Object.entries(sermon.scores)) {
      if (k.endsWith("Score")) scores[k] = v as number | null;
    }
  }

  // ── Integridade (A4/A5): a projeção exibida bate com o run atual? ─────────
  let integrity: ReviewIntegrity | null = null;
  let stageAudit: StageAuditSummary | null = null;
  if (currentRun) {
    let catScores: Record<string, number | null> | null = null;
    try {
      const cat = JSON.parse(currentRun.formative?.categoricalFieldsJson ?? "{}") as { scores?: Record<string, number | null> };
      if (cat.scores && typeof cat.scores === "object") catScores = cat.scores;
    } catch { /* categórico ilegível conta como inconsistência abaixo */ }

    const missingKeys: string[] = [];
    const mismatchFields: string[] = [];
    for (const f of SCORE_FIELD_NAMES) {
      if (INTERP_FIELDS.has(f)) continue; // vêm da Etapa B, não do categórico
      if (!catScores || !(f in catScores)) {
        missingKeys.push(f);
        continue;
      }
      if ((scores[f] ?? null) !== (catScores[f] ?? null)) mismatchFields.push(f);
    }

    const realCalls = await prisma.codingAttempt.count({ where: { analysisRunId: currentRun.id } });
    const numeric = SCORE_FIELD_NAMES.filter((f) => scores[f] != null).length;
    integrity = {
      runStatus: currentRun.status,
      scoresLoaded: Boolean(sermon.scores),
      expected: SCORE_FIELD_NAMES.length,
      numeric,
      nullCount: SCORE_FIELD_NAMES.length - numeric,
      missingKeys,
      mismatchFields,
      evidenceCount: sermon.evidence.length,
      realCalls,
      totalCostUsd: currentRun.totalCostUsd,
    };

    // Parecer da Etapa E persistido neste run (substitui a auditoria v1 na revisão)
    const auditAttempt = await prisma.codingAttempt.findFirst({
      where: { analysisRunId: currentRun.id, attemptType: "AUDIT", status: "SUCCESS" },
      orderBy: { createdAt: "desc" },
      select: { extractedJson: true, model: true },
    });
    if (auditAttempt?.extractedJson) {
      try {
        const a = JSON.parse(auditAttempt.extractedJson) as {
          auditStatus?: string;
          confidenceAfterAudit?: string;
          needsHumanReview?: boolean;
          reviewReason?: string;
          issues?: { severity?: string; field?: string; description?: string; message?: string }[];
          scoreIssues?: { field?: string; currentScore?: number | null; suggestedRange?: [number, number] | null; reason?: string }[];
          classificationIssues?: { field?: string; currentValue?: string | null; suggestedValue?: string | null; reason?: string }[];
          evidenceIssues?: { field?: string; issue?: string }[];
          coverageIssues?: { area?: string; issue?: string }[];
        };
        stageAudit = {
          model: auditAttempt.model,
          auditStatus: a.auditStatus ?? "?",
          confidence: a.confidenceAfterAudit ?? "?",
          needsHumanReview: Boolean(a.needsHumanReview),
          reviewReason: a.reviewReason ?? null,
          issues: (a.issues ?? []).map((i) => ({
            severity: i.severity ?? "medium",
            field: i.field ?? "",
            description: i.description ?? i.message ?? "",
          })),
          scoreIssues: (a.scoreIssues ?? []).map((i) => ({
            field: i.field ?? "",
            currentScore: i.currentScore ?? null,
            suggestedRange: i.suggestedRange ?? null,
            reason: i.reason ?? "",
          })),
          classificationIssues: (a.classificationIssues ?? []).map((i) => ({
            field: i.field ?? "",
            currentValue: i.currentValue ?? null,
            suggestedValue: i.suggestedValue ?? null,
            reason: i.reason ?? "",
          })),
          evidenceIssues: (a.evidenceIssues ?? []).map((i) => ({ field: i.field ?? "", issue: i.issue ?? "" })),
          coverageIssues: (a.coverageIssues ?? []).map((i) => ({ area: i.area ?? "", issue: i.issue ?? "" })),
        };
      } catch { /* sem parecer legível — o painel indica ausência */ }
    }
  }

  return (
    <div className="space-y-4">
    <ReviewForm
      sermon={{
        id: sermon.id,
        title: sermon.title,
        series: sermon.series,
        year: sermon.year,
        youtubeUrl: sermon.youtubeUrl,
        transcriptText: sermon.transcriptText,
      }}
      analysis={{
        status: sermon.analysis.analysisStatus,
        aiModel: sermon.analysis.aiModel,
        confidence: sermon.analysis.confidenceGlobal,
        mainTheme: sermon.analysis.mainTheme,
        biblicalMainText: sermon.analysis.biblicalMainText,
        sermonType: sermon.analysis.sermonType,
        doctrineMain: sermon.analysis.doctrineMain,
        ontologicalVsPragmatic: sermon.analysis.ontologicalVsPragmatic,
        applicationMode: sermon.analysis.applicationMode,
        discourseMode: sermon.analysis.discourseMode,
        criticTarget: sermon.analysis.criticTarget,
        criticTone: sermon.analysis.criticTone,
        healthyOrDemobilizingCritique: sermon.analysis.healthyOrDemobilizingCritique,
        needsHumanReview: sermon.analysis.needsHumanReview,
        reviewReason: sermon.analysis.reviewReason,
        sensitivityLevel: sermon.analysis.sensitivityLevel,
        summary3Lines: sermon.analysis.summary3Lines,
        mainApplication: sermon.analysis.mainApplication,
        possibleFormativeGap: sermon.analysis.possibleFormativeGap,
      }}
      scores={scores}
      evidence={sermon.evidence.map((e) => ({
        id: e.id,
        field: e.scoreField,
        quote: e.evidenceQuote,
        comment: e.analyticalComment,
        start: e.evidenceStartIndex,
        end: e.evidenceEndIndex,
        scoreValue: e.scoreValue,
      }))}
      nextId={next?.sermonId ?? null}
      integrity={integrity}
      stageAudit={stageAudit}
    />
    {/* Auditoria v1 sob demanda: só para pregações SEM run v3 (o v3 tem a Etapa E). */}
    {!currentRun && <AuditButton sermonId={sermon.id} />}
    </div>
  );
}
