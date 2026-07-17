// Orquestrador do pipeline multi-etapas (Rodada H).
// COMPREENDER → INTERPRETAR → PONTUAR → PROVAR → REVISAR → AGREGAR.
// - Cada execução completa é um AnalysisRun (histórico preservado);
// - cada chamada de IA grava um CodingAttempt imutável vinculado ao run;
// - falha numa etapa preserva as anteriores (retomável da etapa que falhou);
// - nenhum score é alterado automaticamente em etapa alguma.
import crypto from "node:crypto";
import { prisma } from "../db";
import { locateAnchors } from "./locate-anchors";
import { chatCompletion, extractJson } from "./openrouter";
import { buildAuditStagePrompt, parseAuditStageResponse } from "./auditStagePrompt";
import { batchFields, buildEvidencePrompt, parseEvidenceResponse, type FieldNeedingEvidence } from "./evidencePrompt";
import {
  buildFormativePrompt,
  buildScoreCompletionPrompt,
  FORMATIVE_COMPLETION_PROMPT_SUFFIX,
  parseFormativeResponse,
} from "./formativePrompt";
import {
  buildInterpretationPrompt,
  compactInterpretationSummary,
  parseInterpretationResponse,
  type InterpretationResponse,
} from "./interpretationPrompt";
import { detectCompositeQuote, locateEvidence } from "./locate-evidence";
import { RUBRIC } from "./rubric";
import {
  applyConditionalApplicability,
  assessScoreCompleteness,
  computeNeedsReview,
  CodingResponseSchema,
  validateBusinessRules,
  type CodingResponse,
} from "./schema";
import {
  AGGREGATE_SCORE_FIELDS,
  applicationModeToOntological,
  FAMILY_SEMANTICS,
  familyOf,
  INTERPRETATION_QUALITY_FIELDS,
  RISK_EVIDENCE_THRESHOLDS,
  SCORE_FIELD_NAMES,
  SCORE_FIELDS,
} from "./score-fields";
import {
  buildStructureGapPrompt,
  buildStructurePrompt,
  compactStructureMap,
  parseStructureResponse,
  parseStructureUnits,
  STRUCTURE_GAP_PROMPT_SUFFIX,
  type StructureResponse,
} from "./structurePrompt";
import { computeStructureCoverage } from "./structure-coverage";
import {
  PIPELINE_STAGES,
  PIPELINE_VERSION,
  STAGE_ATTEMPT_TYPES,
  STRUCTURE_PROMPT_VERSION,
  INTERPRETATION_PROMPT_VERSION,
  FORMATIVE_PROMPT_VERSION,
  EVIDENCE_PROMPT_VERSION,
  AUDIT_STAGE_PROMPT_VERSION,
  type PipelineStage,
} from "./versions";

export interface StageResult {
  ok: boolean;
  runId: string;
  stage: PipelineStage;
  error?: string;
  attemptId?: string;
  skipped?: boolean;
}

export interface RunResult {
  ok: boolean;
  runId: string;
  sermonId: string;
  completedStages: PipelineStage[];
  stoppedAt?: PipelineStage;
  error?: string;
}

const sha256 = (s: string) => crypto.createHash("sha256").update(s).digest("hex");

// H2 — budget de saída por etapa. Generoso o bastante para nunca truncar uma
// resposta legítima; limita saída descontrolada (custo). Estrutura é a maior
// (10–20 macrounidades com resumos); auditoria é a menor (só problemas).
//
// IMPORTANTE (evidência): o teto é COMPARTILHADO entre o raciocínio interno do
// modelo (reasoning tokens) e a resposta. Modelos de raciocínio (ex.: DeepSeek
// v4-pro) gastam milhares de tokens "pensando" ANTES de escrever o JSON; com teto
// baixo, a resposta é cortada (finish_reason:"length") e vira "sem conteúdo"/
// "falha de JSON". A etapa de evidência precisa da saída mais LONGA (citações
// literais em lotes), então recebe folga larga. Teto é limite, não meta: modelos
// sem raciocínio continuam gerando só o necessário e não custam mais por isso.
const STAGE_MAX_TOKENS: Record<PipelineStage, number> = {
  structure: 16_000,
  interpretation: 12_000,
  formative: 12_000,
  evidence: 16_000,
  audit: 4_000,
};

type Usage = { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number; cost?: number } | undefined;

// Acumula tokens/custo da etapa nos totais do run (Entregável 7).
async function accumulateUsage(runId: string, usage: Usage) {
  if (!usage) return;
  const tokens = usage.total_tokens ?? (usage.prompt_tokens ?? 0) + (usage.completion_tokens ?? 0);
  const run = await prisma.analysisRun.findUnique({ where: { id: runId }, select: { totalTokens: true, totalCostUsd: true } });
  await prisma.analysisRun.update({
    where: { id: runId },
    data: {
      totalTokens: (run?.totalTokens ?? 0) + tokens,
      totalCostUsd: usage.cost != null ? (run?.totalCostUsd ?? 0) + usage.cost : run?.totalCostUsd,
    },
  });
}

async function recordStageAttempt(opts: {
  sermonId: string;
  runId: string;
  stage: PipelineStage;
  model: string;
  status: string;
  failStage?: string | null;
  promptVersion: string;
  extras?: Record<string, unknown>;
}): Promise<string> {
  const attempt = await prisma.codingAttempt.create({
    data: {
      sermonId: opts.sermonId,
      analysisRunId: opts.runId,
      attemptType: STAGE_ATTEMPT_TYPES[opts.stage],
      model: opts.model,
      status: opts.status,
      failStage: opts.failStage ?? null,
      promptVersion: opts.promptVersion,
      schemaVersion: PIPELINE_VERSION,
      ...(opts.extras ?? {}),
    },
  });
  return attempt.id;
}

// ── Configuração de modelo por etapa (Bloco C do plano v4) ──────────────────
// Cada etapa pode usar um modelo diferente (ex.: barato em evidência/auditoria).
// Persistida em AnalysisRun.modelConfigurationJson; "default" cobre as etapas
// sem valor específico.
export type StageModelConfig = { default: string } & Partial<Record<PipelineStage, string>>;

const FALLBACK_MODEL = "anthropic/claude-sonnet-4.5";

export function modelForStage(modelConfigurationJson: string | null, stage: PipelineStage): string {
  try {
    const cfg = JSON.parse(modelConfigurationJson ?? "{}") as StageModelConfig;
    return cfg[stage] ?? cfg.default ?? FALLBACK_MODEL;
  } catch {
    return FALLBACK_MODEL;
  }
}

// ── Criação do run ───────────────────────────────────────────────────────────
export async function startRun(
  sermonId: string,
  model: string | StageModelConfig,
  requestedBy?: string,
  opts?: { allowReviewed?: boolean }
): Promise<{ ok: true; runId: string } | { ok: false; error: string }> {
  const sermon = await prisma.sermon.findUnique({
    where: { id: sermonId },
    select: { id: true, isSermon: true, transcriptText: true, analysis: { select: { analysisStatus: true } } },
  });
  if (!sermon || !sermon.isSermon) return { ok: false, error: "pregação não encontrada" };
  // Recodificar revisada exige intenção explícita (confirmação na UI + force na
  // fila). A revisão anterior NUNCA é apagada: os ReviewEvents e o run antigo
  // permanecem no histórico; a projeção nova volta a pregação para ai_coded.
  if (sermon.analysis?.analysisStatus === "reviewed" && !opts?.allowReviewed) {
    return { ok: false, error: "já revisada — recodifique explicitamente pela ação 'Recodificar' (a revisão anterior fica no histórico)" };
  }
  const run = await prisma.analysisRun.create({
    data: {
      sermonId,
      status: "running",
      currentStage: "structure",
      isCurrent: false, // vira true (e o anterior superseded) só quando completar
      requestedBy: requestedBy ?? null,
      modelConfigurationJson: JSON.stringify(typeof model === "string" ? { default: model } : model),
      pipelineVersion: PIPELINE_VERSION,
      structurePromptVersion: STRUCTURE_PROMPT_VERSION,
      interpretationPromptVersion: INTERPRETATION_PROMPT_VERSION,
      formativePromptVersion: FORMATIVE_PROMPT_VERSION,
      evidencePromptVersion: EVIDENCE_PROMPT_VERSION,
      auditPromptVersion: AUDIT_STAGE_PROMPT_VERSION,
      sourceTranscriptHash: sha256(sermon.transcriptText),
    },
  });
  return { ok: true, runId: run.id };
}

async function failRun(runId: string, reason: string) {
  await prisma.analysisRun.update({
    where: { id: runId },
    data: { status: "failed", failedAt: new Date(), failReason: reason },
  });
}

// ── Etapa A — estrutura ──────────────────────────────────────────────────────
export async function runStructureStage(runId: string, modelOverride?: string): Promise<StageResult> {
  const run = await prisma.analysisRun.findUnique({
    where: { id: runId },
    include: { structure: { select: { id: true } }, sermon: { select: { id: true, title: true, series: true, year: true, transcriptText: true } } },
  });
  if (!run) return { ok: false, runId, stage: "structure", error: "run não encontrado" };
  if (run.structure) return { ok: true, runId, stage: "structure", skipped: true };

  const model = modelOverride ?? modelForStage(run.modelConfigurationJson, "structure");
  const startedAt = Date.now();
  const { system, user, version } = buildStructurePrompt(run.sermon);

  let raw;
  try {
    raw = await chatCompletion({ model, system, user, maxTokens: STAGE_MAX_TOKENS.structure });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    await recordStageAttempt({
      sermonId: run.sermonId, runId, stage: "structure", model, status: "FAILED_OPENROUTER",
      failStage: "estrutura: chamada ao provedor", promptVersion: version,
    });
    await failRun(runId, `estrutura: ${msg}`);
    return { ok: false, runId, stage: "structure", error: msg };
  }
  const meta = raw.usage ? JSON.stringify({ ...raw.usage, requestId: raw.requestId }) : null;
  // Toda chamada real conta no total do run — mesmo que o parse falhe depois (H1).
  await accumulateUsage(runId, raw.usage as Usage);

  let extracted: unknown;
  try {
    extracted = extractJson(raw.content);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    await recordStageAttempt({
      sermonId: run.sermonId, runId, stage: "structure", model, status: "FAILED_JSON",
      failStage: "estrutura: extração de JSON", promptVersion: version,
      extras: { rawResponseText: raw.content, openrouterMetaJson: meta },
    });
    await failRun(runId, `estrutura: ${msg}`);
    return { ok: false, runId, stage: "structure", error: msg };
  }

  const parsedRes = parseStructureResponse(extracted);
  if (!parsedRes.success) {
    const msg = `estrutura inválida: ${parsedRes.issues.slice(0, 3).join("; ")}`;
    await recordStageAttempt({
      sermonId: run.sermonId, runId, stage: "structure", model, status: "FAILED_SCHEMA",
      failStage: "estrutura: validação de schema", promptVersion: version,
      extras: {
        rawResponseText: raw.content,
        extractedJson: JSON.stringify(extracted),
        validationIssuesJson: JSON.stringify({ schemaIssues: parsedRes.issues, enumNormalizations: parsedRes.normalizations }),
        openrouterMetaJson: meta,
      },
    });
    await failRun(runId, msg);
    return { ok: false, runId, stage: "structure", error: msg };
  }
  let structure = parsedRes.data;
  const transcript = run.sermon.transcriptText;

  // Localização determinística dos anchors (ajuste 10)
  const locate = (units: StructureResponse["discourseUnits"]) =>
    locateAnchors(transcript, units.map((u) => ({ order: u.order, startAnchor: u.startAnchor, endAnchor: u.endAnchor })));
  let anchors = locate(structure.discourseUnits);

  // B1 — cobertura decide o sucesso, não a contagem de unidades.
  let coverage = computeStructureCoverage(transcript.length, anchors);

  // Uma rodada de reparo: pede macrounidades SÓ para as maiores lacunas,
  // preservando as unidades válidas. Envia apenas os excertos (custo baixo).
  if (coverage.incomplete && coverage.gaps.length > 0) {
    const excerpts = coverage.gaps
      .filter((g) => g.length >= 800)
      .slice(0, 3)
      .map((g, i) => ({
        index: i + 1,
        startIndex: g.start,
        text: transcript.slice(g.start, Math.min(g.end, g.start + 15000)),
      }));
    if (excerpts.length > 0) {
      const gapPrompt = buildStructureGapPrompt({
        title: run.sermon.title,
        mainThesis: structure.mainThesis.description,
        existingUnitsCompact: structure.discourseUnits
          .map((u) => `${u.order}. [${u.function}] ${u.descriptiveTitle}`)
          .join("\n"),
        gapExcerpts: excerpts,
      });
      const gapVersion = version + STRUCTURE_GAP_PROMPT_SUFFIX;
      const call = await stageCall({
        sermonId: run.sermonId, runId, stage: "structure", model,
        system: gapPrompt.system, user: gapPrompt.user, version: gapVersion,
      });
      if (!call.ok) return { ok: false, runId, stage: "structure", error: call.error };
      const parsedUnits = parseStructureUnits(call.extracted);
      if (parsedUnits.success && parsedUnits.units.length > 0) {
        await recordStageAttempt({
          sermonId: run.sermonId, runId, stage: "structure", model, status: "SUCCESS",
          promptVersion: gapVersion,
          extras: {
            rawResponseText: call.raw.content,
            extractedJson: JSON.stringify({ discourseUnits: parsedUnits.units }),
            openrouterMetaJson: call.meta,
          },
        });
        // Merge: unidades novas entram e a ordem é recalculada pela posição real.
        const mergedRaw = [
          ...structure.discourseUnits,
          ...parsedUnits.units.map((u, i) => ({ ...u, order: structure.discourseUnits.length + i + 1 })),
        ];
        const tmpLoc = locate(mergedRaw);
        const posByOrder = new Map(tmpLoc.map((l) => [l.order, l.startIndex ?? Number.MAX_SAFE_INTEGER]));
        const merged = [...mergedRaw]
          .sort((a, b) => (posByOrder.get(a.order) ?? 0) - (posByOrder.get(b.order) ?? 0))
          .map((u, i) => ({ ...u, order: i + 1 }));
        structure = { ...structure, discourseUnits: merged };
        anchors = locate(merged);
        coverage = computeStructureCoverage(transcript.length, anchors);
      } else {
        await recordStageAttempt({
          sermonId: run.sermonId, runId, stage: "structure", model, status: "FAILED_SCHEMA",
          failStage: "estrutura: reparo de lacunas ilegível", promptVersion: gapVersion,
          extras: { rawResponseText: call.raw.content, openrouterMetaJson: call.meta },
        });
      }
    }
  }

  // Cobertura ainda insuficiente após o reparo ⇒ INCOMPLETE_STRUCTURE.
  // A etapa NÃO persiste (retomável do zero) e nada é projetado — sucesso
  // falso com blocos extensos ignorados era o defeito central do DeepSeek.
  if (coverage.incomplete) {
    await recordStageAttempt({
      sermonId: run.sermonId, runId, stage: "structure", model, status: "INCOMPLETE_STRUCTURE",
      failStage: "estrutura: cobertura insuficiente da transcrição", promptVersion: version,
      extras: {
        rawResponseText: raw.content,
        extractedJson: JSON.stringify(structure),
        validationIssuesJson: JSON.stringify({ coverage, enumNormalizations: parsedRes.normalizations }),
        evidenceValidationJson: JSON.stringify(anchors),
        openrouterMetaJson: meta,
      },
    });
    const top = coverage.warnings.slice(0, 2).map((w) => w.message).join("; ");
    return {
      ok: false, runId, stage: "structure",
      error: `estrutura incompleta (cobertura ${(coverage.coverageRatio * 100).toFixed(0)}%): ${top} — re-execute a etapa ou use um modelo mais capaz`,
    };
  }

  const attemptId = await recordStageAttempt({
    sermonId: run.sermonId, runId, stage: "structure", model, status: "SUCCESS",
    promptVersion: version,
    extras: {
      rawResponseText: raw.content,
      extractedJson: JSON.stringify(structure),
      validationIssuesJson: JSON.stringify({ enumNormalizations: parsedRes.normalizations, coverage }),
      evidenceValidationJson: JSON.stringify(anchors),
      openrouterMetaJson: meta,
    },
  });

  await prisma.sermonStructureAnalysis.create({
    data: {
      analysisRunId: runId,
      structureJson: JSON.stringify(structure),
      anchorsLocatedJson: JSON.stringify(anchors),
      model,
      promptVersion: version,
      inputHash: sha256(system + "\n" + user),
      outputHash: sha256(raw.content),
      tokenUsageJson: meta,
      durationMs: Date.now() - startedAt,
    },
  });
  await prisma.analysisRun.update({ where: { id: runId }, data: { currentStage: "interpretation" } });

  return { ok: true, runId, stage: "structure", attemptId };
}


// Helper genérico: chamada de IA de uma etapa com falhas registradas
// (CodingAttempt imutável) e run marcado como failed — reduz boilerplate.
async function stageCall(opts: {
  sermonId: string;
  runId: string;
  stage: PipelineStage;
  model: string;
  system: string;
  user: string;
  version: string;
}): Promise<
  | { ok: true; raw: Awaited<ReturnType<typeof chatCompletion>>; extracted: unknown; meta: string | null }
  | { ok: false; error: string }
> {
  let raw;
  try {
    raw = await chatCompletion({
      model: opts.model,
      system: opts.system,
      user: opts.user,
      maxTokens: STAGE_MAX_TOKENS[opts.stage],
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    await recordStageAttempt({
      sermonId: opts.sermonId, runId: opts.runId, stage: opts.stage, model: opts.model,
      status: "FAILED_OPENROUTER", failStage: `${opts.stage}: chamada ao provedor`, promptVersion: opts.version,
    });
    await failRun(opts.runId, `${opts.stage}: ${msg}`);
    return { ok: false, error: msg };
  }
  const meta = raw.usage ? JSON.stringify({ ...raw.usage, requestId: raw.requestId }) : null;
  // Toda chamada real conta no total do run — mesmo que o parse falhe depois (H1).
  await accumulateUsage(opts.runId, raw.usage as Usage);
  let extracted: unknown;
  try {
    extracted = extractJson(raw.content);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    await recordStageAttempt({
      sermonId: opts.sermonId, runId: opts.runId, stage: opts.stage, model: opts.model,
      status: "FAILED_JSON", failStage: `${opts.stage}: extração de JSON`, promptVersion: opts.version,
      extras: { rawResponseText: raw.content, openrouterMetaJson: meta },
    });
    await failRun(opts.runId, `${opts.stage}: ${msg}`);
    return { ok: false, error: msg };
  }
  return { ok: true, raw, extracted, meta };
}

async function recordSchemaFailure(opts: {
  sermonId: string;
  runId: string;
  stage: PipelineStage;
  model: string;
  version: string;
  rawContent: string;
  extracted: unknown;
  issues: string[];
  normalizations: unknown[];
  meta: string | null;
}): Promise<string> {
  const msg = `${opts.stage}: schema inválido: ${opts.issues.slice(0, 3).join("; ")}`;
  await recordStageAttempt({
    sermonId: opts.sermonId, runId: opts.runId, stage: opts.stage, model: opts.model,
    status: "FAILED_SCHEMA", failStage: `${opts.stage}: validação de schema`, promptVersion: opts.version,
    extras: {
      rawResponseText: opts.rawContent,
      extractedJson: JSON.stringify(opts.extracted),
      validationIssuesJson: JSON.stringify({ schemaIssues: opts.issues, enumNormalizations: opts.normalizations }),
      openrouterMetaJson: opts.meta,
    },
  });
  await failRun(opts.runId, msg);
  return msg;
}

// ── Etapa B — interpretação (hermenêutica/argumentação/homilética) ──────────
export async function runInterpretationStage(runId: string, modelOverride?: string): Promise<StageResult> {
  const run = await prisma.analysisRun.findUnique({
    where: { id: runId },
    include: {
      structure: { select: { structureJson: true } },
      interpretation: { select: { id: true } },
      sermon: { select: { id: true, title: true, series: true, year: true, transcriptText: true } },
    },
  });
  if (!run) return { ok: false, runId, stage: "interpretation", error: "run não encontrado" };
  if (run.interpretation) return { ok: true, runId, stage: "interpretation", skipped: true };
  if (!run.structure) return { ok: false, runId, stage: "interpretation", error: "estrutura ausente — execute a Etapa A primeiro" };

  const model = modelOverride ?? modelForStage(run.modelConfigurationJson, "interpretation");
  const startedAt = Date.now();
  const structure = JSON.parse(run.structure.structureJson) as StructureResponse;
  const { system, user, version } = buildInterpretationPrompt({
    title: run.sermon.title,
    series: run.sermon.series,
    year: run.sermon.year,
    transcriptText: run.sermon.transcriptText,
    structureMap: compactStructureMap(structure),
  });

  const call = await stageCall({ sermonId: run.sermonId, runId, stage: "interpretation", model, system, user, version });
  if (!call.ok) return { ok: false, runId, stage: "interpretation", error: call.error };

  const parsed = parseInterpretationResponse(call.extracted);
  if (!parsed.success) {
    const msg = await recordSchemaFailure({
      sermonId: run.sermonId, runId, stage: "interpretation", model, version,
      rawContent: call.raw.content, extracted: call.extracted, issues: parsed.issues,
      normalizations: parsed.normalizations, meta: call.meta,
    });
    return { ok: false, runId, stage: "interpretation", error: msg };
  }

  const attemptId = await recordStageAttempt({
    sermonId: run.sermonId, runId, stage: "interpretation", model, status: "SUCCESS", promptVersion: version,
    extras: {
      rawResponseText: call.raw.content,
      extractedJson: JSON.stringify(parsed.data),
      validationIssuesJson: parsed.normalizations.length
        ? JSON.stringify({ enumNormalizations: parsed.normalizations })
        : null,
      openrouterMetaJson: call.meta,
    },
  });

  await prisma.sermonInterpretationAnalysis.create({
    data: {
      analysisRunId: runId,
      hermeneuticsJson: JSON.stringify(parsed.data.hermeneutics),
      argumentationJson: JSON.stringify(parsed.data.argumentation),
      homileticsJson: JSON.stringify(parsed.data.homiletics),
      model,
      promptVersion: version,
      inputHash: sha256(system + "\n" + user),
      outputHash: sha256(call.raw.content),
      tokenUsageJson: call.meta,
      durationMs: Date.now() - startedAt,
    },
  });
  await prisma.analysisRun.update({ where: { id: runId }, data: { currentStage: "formative" } });

  return { ok: true, runId, stage: "interpretation", attemptId };
}

// ── Etapa C — formação e scores por família ─────────────────────────────────
// Status inicial de evidência por campo (§12): definido AQUI, refinado na Etapa D.
function initialScoreMetadata(parsed: { scores: Record<string, number | null>; confianca: string }) {
  const meta: Record<string, { confidence: string; evidenceStatus: string; evidenceBasis: string | null }> = {};
  for (const f of SCORE_FIELDS) {
    const v = parsed.scores[f.field];
    if (v == null) continue;
    if (AGGREGATE_SCORE_FIELDS.has(f.field)) {
      meta[f.field] = { confidence: parsed.confianca, evidenceStatus: "aggregate_derived", evidenceBasis: "aggregate_derived" };
      continue;
    }
    const threshold = RISK_EVIDENCE_THRESHOLDS[f.field] ?? 4;
    meta[f.field] =
      v >= threshold
        ? { confidence: parsed.confianca, evidenceStatus: "evidence_pending", evidenceBasis: null }
        : { confidence: parsed.confianca, evidenceStatus: "evidence_not_required", evidenceBasis: null };
  }
  return meta;
}

export async function runFormativeStage(runId: string, modelOverride?: string): Promise<StageResult> {
  const run = await prisma.analysisRun.findUnique({
    where: { id: runId },
    include: {
      structure: { select: { structureJson: true } },
      interpretation: { select: { hermeneuticsJson: true, argumentationJson: true, homileticsJson: true } },
      formative: { select: { id: true } },
      sermon: { select: { id: true, title: true, series: true, year: true, transcriptText: true } },
    },
  });
  if (!run) return { ok: false, runId, stage: "formative", error: "run não encontrado" };
  if (run.formative) return { ok: true, runId, stage: "formative", skipped: true };
  if (!run.structure || !run.interpretation) {
    return { ok: false, runId, stage: "formative", error: "etapas A/B ausentes — execute-as primeiro" };
  }

  const model = modelOverride ?? modelForStage(run.modelConfigurationJson, "formative");
  const startedAt = Date.now();
  const structure = JSON.parse(run.structure.structureJson) as StructureResponse;
  const interpretation = {
    hermeneutics: JSON.parse(run.interpretation.hermeneuticsJson),
    argumentation: JSON.parse(run.interpretation.argumentationJson),
    homiletics: JSON.parse(run.interpretation.homileticsJson),
  } as InterpretationResponse;

  const { system, user, version } = buildFormativePrompt({
    title: run.sermon.title,
    series: run.sermon.series,
    year: run.sermon.year,
    transcriptText: run.sermon.transcriptText,
    structureMap: compactStructureMap(structure),
    interpretationSummary: compactInterpretationSummary(interpretation),
  });

  const call = await stageCall({ sermonId: run.sermonId, runId, stage: "formative", model, system, user, version });
  if (!call.ok) return { ok: false, runId, stage: "formative", error: call.error };

  // ── B2 — completude do catálogo ANTES do parse tolerante ─────────────────
  // Chave ausente ≠ null: modelos fracos omitem campos e a etapa era SUCCESS.
  let extractedRaw = (call.extracted ?? {}) as Record<string, unknown>;
  let completeness = assessScoreCompleteness((extractedRaw as { scores?: unknown }).scores);

  if (!completeness.complete) {
    // Reparo direcionado: pontua SÓ os campos pendentes, preservando os válidos.
    const pendingNames = [...completeness.missingScoreFields, ...completeness.invalidTypeFields.map((f) => f.field)];
    const pendingDefs = SCORE_FIELDS.filter((f) => pendingNames.includes(f.field)).map((f) => ({
      field: f.field,
      label: f.label,
      familyLabel: FAMILY_SEMANTICS[f.family].label,
      scale: FAMILY_SEMANTICS[f.family].scale,
      rubricHint: RUBRIC[f.field] ?? null,
    }));
    const compPrompt = buildScoreCompletionPrompt({
      title: run.sermon.title,
      transcriptText: run.sermon.transcriptText,
      structureMap: compactStructureMap(structure),
      pendingFields: pendingDefs,
    });
    const compVersion = version + FORMATIVE_COMPLETION_PROMPT_SUFFIX;
    const comp = await stageCall({
      sermonId: run.sermonId, runId, stage: "formative", model,
      system: compPrompt.system, user: compPrompt.user, version: compVersion,
    });
    if (!comp.ok) return { ok: false, runId, stage: "formative", error: comp.error };
    const compScores = ((comp.extracted as { scores?: Record<string, unknown> })?.scores ?? {}) as Record<string, unknown>;
    await recordStageAttempt({
      sermonId: run.sermonId, runId, stage: "formative", model, status: "SUCCESS", promptVersion: compVersion,
      extras: {
        rawResponseText: comp.raw.content,
        extractedJson: JSON.stringify({ scores: compScores }),
        validationIssuesJson: JSON.stringify({ pendingFields: pendingNames }),
        openrouterMetaJson: comp.meta,
      },
    });
    const mergedScores = { ...((extractedRaw.scores as Record<string, unknown>) ?? {}) };
    for (const f of pendingNames) {
      const v = compScores[f];
      if (v === null || (typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= 5)) mergedScores[f] = v;
    }
    extractedRaw = { ...extractedRaw, scores: mergedScores };
    completeness = assessScoreCompleteness(mergedScores);
  }

  if (!completeness.complete) {
    // missing > 0 NUNCA vira SUCCESS (regra do plano). Etapa retomável; nada projetado.
    await recordStageAttempt({
      sermonId: run.sermonId, runId, stage: "formative", model, status: "INCOMPLETE_SCORING",
      failStage: "formação: catálogo de scores incompleto", promptVersion: version,
      extras: {
        rawResponseText: call.raw.content,
        extractedJson: JSON.stringify(call.extracted),
        validationIssuesJson: JSON.stringify({ completeness }),
        openrouterMetaJson: call.meta,
      },
    });
    return {
      ok: false, runId, stage: "formative",
      error: `pontuação incompleta mesmo após reparo: ${completeness.missing} campo(s) ausente(s)${completeness.invalidType ? ` e ${completeness.invalidType} com tipo inválido` : ""} (ex.: ${[...completeness.missingScoreFields, ...completeness.invalidTypeFields.map((f) => f.field)].slice(0, 3).join(", ")}) — o modelo não devolveu o catálogo completo`,
    };
  }

  const parsed = parseFormativeResponse(extractedRaw);
  if (!parsed.success) {
    const msg = await recordSchemaFailure({
      sermonId: run.sermonId, runId, stage: "formative", model, version,
      rawContent: call.raw.content, extracted: call.extracted, issues: parsed.issues,
      normalizations: parsed.normalizations, meta: call.meta,
    });
    return { ok: false, runId, stage: "formative", error: msg };
  }

  // Aplicabilidade condicional: incoerência → gatilho de revisão (nunca falha
  // técnica; nenhum score alterado). Persistido para as etapas D/E.
  const conditional = applyConditionalApplicability(parsed.data);
  const scoreMetadata = initialScoreMetadata(parsed.data);

  const { formation, gap_analysis, ...categorical } = parsed.data;

  const attemptId = await recordStageAttempt({
    sermonId: run.sermonId, runId, stage: "formative", model, status: "SUCCESS", promptVersion: version,
    extras: {
      rawResponseText: call.raw.content,
      extractedJson: JSON.stringify(parsed.data),
      validationIssuesJson: JSON.stringify({
        enumNormalizations: parsed.normalizations,
        warnings: conditional.warnings,
        reviewTriggers: conditional.reviewTriggers,
        scoreCompleteness: completeness,
      }),
      openrouterMetaJson: call.meta,
    },
  });

  await prisma.sermonFormativeAnalysis.create({
    data: {
      analysisRunId: runId,
      formationJson: JSON.stringify(formation),
      categoricalFieldsJson: JSON.stringify(categorical),
      gapAnalysisJson: JSON.stringify(gap_analysis),
      scoreMetadataJson: JSON.stringify(scoreMetadata),
      model,
      promptVersion: version,
      inputHash: sha256(system + "\n" + user),
      outputHash: sha256(call.raw.content),
      tokenUsageJson: call.meta,
      durationMs: Date.now() - startedAt,
    },
  });
  await prisma.analysisRun.update({ where: { id: runId }, data: { currentStage: "evidence" } });

  return { ok: true, runId, stage: "formative", attemptId };
}

// ── Etapa D — extração direcionada e validação de evidências (§7) ───────────
function pathGet(obj: unknown, path: string): unknown {
  return path.split(".").reduce<unknown>((acc, k) => (acc && typeof acc === "object" ? (acc as Record<string, unknown>)[k] : undefined), obj);
}

const FIELD_LABELS = new Map(SCORE_FIELDS.map((f) => [f.field, f.label]));

export async function runEvidenceStage(runId: string, modelOverride?: string): Promise<StageResult> {
  const run = await prisma.analysisRun.findUnique({
    where: { id: runId },
    include: {
      formative: { select: { categoricalFieldsJson: true, scoreMetadataJson: true } },
      interpretation: { select: { hermeneuticsJson: true, argumentationJson: true, homileticsJson: true } },
      sermon: { select: { id: true, title: true, transcriptText: true } },
    },
  });
  if (!run) return { ok: false, runId, stage: "evidence", error: "run não encontrado" };
  if (!run.formative) return { ok: false, runId, stage: "evidence", error: "etapa formativa ausente — execute-a primeiro" };
  const alreadyValidated = await prisma.sermonEvidence.count({ where: { analysisRunId: runId } });
  if (alreadyValidated > 0) return { ok: true, runId, stage: "evidence", skipped: true };

  const catParse = CodingResponseSchema.safeParse(JSON.parse(run.formative.categoricalFieldsJson));
  if (!catParse.success) return { ok: false, runId, stage: "evidence", error: "categoricalFieldsJson inválido no run" };
  const categorical: CodingResponse = catParse.data;
  const model = modelOverride ?? modelForStage(run.modelConfigurationJson, "evidence");
  const transcript = run.sermon.transcriptText;

  // Campos que exigem evidência: score ≥ limiar; agregados NUNCA entram (§9).
  const needing: FieldNeedingEvidence[] = Object.entries(categorical.scores)
    .filter(([field, score]) => {
      if (score == null || AGGREGATE_SCORE_FIELDS.has(field)) return false;
      return score >= (RISK_EVIDENCE_THRESHOLDS[field] ?? 4);
    })
    .map(([field, score]) => ({
      field,
      label: FIELD_LABELS.get(field) ?? field,
      score: score as number,
      familyLabel: FAMILY_SEMANTICS[familyOf(field)].label,
      rubricHint: RUBRIC[field],
    }));

  // Rerun da etapa substitui as candidatas anteriores DESTE run (auditoria
  // completa continua nos CodingAttempts imutáveis).
  await prisma.evidenceCandidate.deleteMany({ where: { analysisRunId: runId } });

  // H4 — 1 chamada quando couber; cada lote extra reenvia a transcrição inteira.
  const batches = batchFields(needing);
  const batchCostWarning =
    batches.length > 2
      ? `custo: ${batches.length} lotes de evidência (${needing.length} campos) — cada lote reenvia a transcrição completa`
      : null;
  const collected: { field: string; quote: string; reason: string }[] = [];
  for (const batch of batches) {
    const { system, user, version } = buildEvidencePrompt({ title: run.sermon.title, transcriptText: transcript, fields: batch });
    const call = await stageCall({ sermonId: run.sermonId, runId, stage: "evidence", model, system, user, version });
    if (!call.ok) return { ok: false, runId, stage: "evidence", error: call.error };
    const parsed = parseEvidenceResponse(call.extracted);
    if (!parsed.success) {
      const msg = await recordSchemaFailure({
        sermonId: run.sermonId, runId, stage: "evidence", model, version,
        rawContent: call.raw.content, extracted: call.extracted, issues: parsed.issues,
        normalizations: parsed.normalizations, meta: call.meta,
      });
      return { ok: false, runId, stage: "evidence", error: msg };
    }
    await recordStageAttempt({
      sermonId: run.sermonId, runId, stage: "evidence", model, status: "SUCCESS",
      promptVersion: version,
      extras: {
        rawResponseText: call.raw.content,
        extractedJson: JSON.stringify(parsed.data),
        validationIssuesJson: batchCostWarning ? JSON.stringify({ costWarning: batchCostWarning }) : null,
        openrouterMetaJson: call.meta,
      },
    });
    collected.push(...parsed.data.evidences);
  }

  // Classificar e localizar TODAS as candidatas (nenhuma interrompe o loop).
  const located: { field: string; quote: string; reason: string; startIndex: number; endIndex: number }[] = [];
  const candidateRows: {
    analysisRunId: string; field: string; quote: string; reason: string;
    locationStatus: string; rejectionReason: string | null; startIndex: number | null; endIndex: number | null;
    model: string; promptVersion: string;
  }[] = [];
  for (const ev of collected) {
    const base = {
      analysisRunId: runId, field: ev.field, quote: ev.quote, reason: ev.reason,
      model, promptVersion: run.evidencePromptVersion ?? "",
    };
    if (AGGREGATE_SCORE_FIELDS.has(ev.field)) {
      candidateRows.push({ ...base, locationStatus: "ignored_aggregate", rejectionReason: "agregado nunca tem evidência própria", startIndex: null, endIndex: null });
      continue;
    }
    const comp = detectCompositeQuote(ev.quote);
    if (comp.isComposite) {
      candidateRows.push({ ...base, locationStatus: "composite_rejected", rejectionReason: comp.reason, startIndex: null, endIndex: null });
      continue;
    }
    const loc = locateEvidence(transcript, ev.quote);
    if (!loc) {
      candidateRows.push({ ...base, locationStatus: "unlocated", rejectionReason: "não localizada na transcrição", startIndex: null, endIndex: null });
      continue;
    }
    candidateRows.push({ ...base, locationStatus: "located", rejectionReason: null, startIndex: loc.startIndex, endIndex: loc.endIndex });
    located.push({ field: ev.field, quote: loc.exactQuote, reason: ev.reason, startIndex: loc.startIndex, endIndex: loc.endIndex });
  }
  await prisma.evidenceCandidate.createMany({ data: candidateRows });

  const locatedFields = new Set(located.map((e) => e.field));
  const bizIssues = validateBusinessRules(categorical, locatedFields);
  if (bizIssues.length > 0) {
    // Gap reparável: run NÃO é marcado failed — fica em "evidence", retomável
    // (reparo/revisão humana). Nenhum score é alterado (Entregável 6, caso 2).
    await recordStageAttempt({
      sermonId: run.sermonId, runId, stage: "evidence", model, status: "REPAIRABLE_EVIDENCE_GAP",
      failStage: "evidência obrigatória não localizada", promptVersion: run.evidencePromptVersion ?? "",
      extras: {
        businessRuleIssuesJson: JSON.stringify(bizIssues),
        evidenceValidationJson: JSON.stringify(candidateRows.map((c) => ({ campo: c.field, status: c.locationStatus }))),
      },
    });
    return {
      ok: false, runId, stage: "evidence",
      error: `evidência obrigatória não localizada para ${bizIssues.length} campo(s): ${bizIssues.slice(0, 3).map((i) => i.field).join(", ")} — nenhum score alterado; use reparo ou revisão humana`,
    };
  }

  // ── Projeção "atual": SermonScores/SermonAnalysis/SermonEvidence ──────────
  const scoresData: Record<string, number | null> = {};
  for (const f of SCORE_FIELD_NAMES) scoresData[f] = categorical.scores[f] ?? null;
  // Campos de qualidade da Etapa B (mapeados dos JSONs da interpretação)
  const interp = run.interpretation
    ? {
        hermeneutics: JSON.parse(run.interpretation.hermeneuticsJson),
        argumentation: JSON.parse(run.interpretation.argumentationJson),
        homiletics: JSON.parse(run.interpretation.homileticsJson),
      }
    : null;
  for (const q of INTERPRETATION_QUALITY_FIELDS) {
    const v = interp ? pathGet(interp, q.source) : null;
    scoresData[q.field] = typeof v === "number" ? v : null;
  }

  const conditional = applyConditionalApplicability(categorical);
  const baseReview = computeNeedsReview(categorical);
  const triggerReasons = conditional.reviewTriggers.map((t) => t.message);
  const needs = baseReview.needs || triggerReasons.length > 0;
  const reason = [baseReview.reason, ...triggerReasons].filter(Boolean).join("; ") || null;

  const analysisFields = {
    confidenceGlobal: categorical.confianca,
    biblicalMainText: categorical.texto_biblico_principal,
    sermonType: categorical.tipo_de_pregacao,
    mainTheme: categorical.tema_central,
    secondaryThemes: JSON.stringify(categorical.temas_secundarios),
    doctrineMain: categorical.doutrina_principal,
    ontologicalVsPragmatic:
      categorical.application_mode !== "not_identifiable"
        ? applicationModeToOntological(categorical.application_mode)
        : categorical.ontological_vs_pragmatic,
    applicationMode: categorical.application_mode,
    discourseMode: categorical.discourse_mode,
    critiqueShareEstimate: categorical.critique_share_estimate,
    criticTarget: categorical.critic_target,
    criticTone: categorical.critic_tone,
    healthyOrDemobilizingCritique: categorical.healthy_or_demobilizing_critique,
    politicalCritiqueTarget: categorical.political_critique_target,
    sensitivityLevel: categorical.sensitivity_level,
    needsHumanReview: needs,
    reviewReason: reason,
    summary3Lines: categorical.resumo_3_linhas,
    mainApplication: categorical.aplicacao_principal,
    possibleFormativeGap: categorical.possivel_lacuna_formativa,
    pipelineVersion: run.pipelineVersion,
  };

  await prisma.$transaction([
    prisma.sermonAnalysis.upsert({
      where: { sermonId: run.sermonId },
      create: {
        sermonId: run.sermonId, analysisStatus: "ai_coded", aiModel: model, aiCodedAt: new Date(), aiError: null,
        aiScoresJson: JSON.stringify(scoresData), ...analysisFields,
      },
      update: {
        analysisStatus: "ai_coded", aiModel: model, aiCodedAt: new Date(), aiError: null,
        aiScoresJson: JSON.stringify(scoresData), reviewStatus: null, reviewedBy: null, reviewedAt: null,
        ...analysisFields,
      },
    }),
    prisma.sermonScores.upsert({
      where: { sermonId: run.sermonId },
      create: { sermonId: run.sermonId, ...scoresData },
      update: scoresData,
    }),
    prisma.sermonEvidence.deleteMany({
      where: { sermonId: run.sermonId, analysisMethod: { in: ["ai_coding", "ai_repair", "ai_pipeline"] } },
    }),
    prisma.sermonEvidence.createMany({
      data: located.map((ev) => ({
        sermonId: run.sermonId,
        category: ev.field,
        scoreField: ev.field,
        scoreValue: categorical.scores[ev.field] ?? null,
        evidenceQuote: ev.quote,
        evidenceStartIndex: ev.startIndex,
        evidenceEndIndex: ev.endIndex,
        analyticalComment: ev.reason,
        analysisMethod: "ai_pipeline",
        confidence: categorical.confianca,
        analysisRunId: runId,
        promptVersion: run.evidencePromptVersion,
        evidenceBasis: "direct_quote",
      })),
    }),
    // Troca do run atual: anterior vira superseded (histórico preservado)
    prisma.analysisRun.updateMany({
      where: { sermonId: run.sermonId, isCurrent: true, NOT: { id: runId } },
      data: { isCurrent: false, status: "superseded" },
    }),
    prisma.analysisRun.update({ where: { id: runId }, data: { isCurrent: true, currentStage: "audit" } }),
  ]);

  // Refina scoreMetadata (§12): validated/evidence_missing + supportingEvidenceIds
  const savedEvidence = await prisma.sermonEvidence.findMany({
    where: { analysisRunId: runId },
    select: { id: true, scoreField: true },
  });
  const byField = new Map<string, string[]>();
  for (const e of savedEvidence) byField.set(e.scoreField, [...(byField.get(e.scoreField) ?? []), e.id]);
  const scoreMetadata = JSON.parse(run.formative.scoreMetadataJson ?? "{}") as Record<string, Record<string, unknown>>;
  for (const [field, meta] of Object.entries(scoreMetadata)) {
    const ids = byField.get(field) ?? [];
    if (ids.length > 0) {
      meta.evidenceStatus = "validated";
      meta.evidenceBasis = ids.length > 1 ? "multiple_quotes" : "direct_quote";
      meta.supportingEvidenceIds = ids;
    } else if (meta.evidenceStatus === "evidence_pending") {
      meta.evidenceStatus = "evidence_missing";
    }
  }
  const metaStr = JSON.stringify(scoreMetadata);
  await prisma.sermonAnalysis.update({ where: { sermonId: run.sermonId }, data: { scoreMetadataJson: metaStr } });
  await prisma.sermonFormativeAnalysis.update({ where: { analysisRunId: runId }, data: { scoreMetadataJson: metaStr } });

  return { ok: true, runId, stage: "evidence" };
}

// ── Etapa E — auditoria semântica (§11) ─────────────────────────────────────
// Entrada SEM transcrição integral (custo): análises estruturadas + scores +
// evidências localizadas + achados determinísticos. Só RELATA — nenhuma
// correção é aplicada; incoerência apenas eleva needsHumanReview.
export async function runAuditStage(runId: string, modelOverride?: string): Promise<StageResult> {
  const run = await prisma.analysisRun.findUnique({
    where: { id: runId },
    include: {
      structure: { select: { structureJson: true } },
      interpretation: { select: { hermeneuticsJson: true, argumentationJson: true, homileticsJson: true } },
      formative: { select: { categoricalFieldsJson: true, scoreMetadataJson: true } },
      sermon: { select: { id: true, title: true } },
    },
  });
  if (!run) return { ok: false, runId, stage: "audit", error: "run não encontrado" };
  if (!run.structure || !run.interpretation || !run.formative) {
    return { ok: false, runId, stage: "audit", error: "etapas anteriores ausentes — complete A–D primeiro" };
  }
  const done = await prisma.codingAttempt.findFirst({
    where: { analysisRunId: runId, attemptType: "AUDIT", status: "SUCCESS" },
    select: { id: true },
  });
  if (done) return { ok: true, runId, stage: "audit", skipped: true };

  const model = modelOverride ?? modelForStage(run.modelConfigurationJson, "audit");
  const structure = JSON.parse(run.structure.structureJson) as StructureResponse;
  const interpretation = {
    hermeneutics: JSON.parse(run.interpretation.hermeneuticsJson),
    argumentation: JSON.parse(run.interpretation.argumentationJson),
    homiletics: JSON.parse(run.interpretation.homileticsJson),
  } as InterpretationResponse;
  const catParse = CodingResponseSchema.safeParse(JSON.parse(run.formative.categoricalFieldsJson));
  const categorical = catParse.success ? catParse.data : null;
  const conditional = categorical ? applyConditionalApplicability(categorical) : { warnings: [], reviewTriggers: [] };

  const savedEvidence = await prisma.sermonEvidence.findMany({
    where: { analysisRunId: runId },
    select: { scoreField: true, scoreValue: true, evidenceQuote: true },
  });

  const { system, user, version } = buildAuditStagePrompt({
    title: run.sermon.title,
    structureMap: compactStructureMap(structure),
    interpretationSummary: compactInterpretationSummary(interpretation),
    categoricalJson: run.formative.categoricalFieldsJson,
    scoreMetadataJson: run.formative.scoreMetadataJson ?? "{}",
    locatedEvidence: savedEvidence.map((e) => ({ field: e.scoreField, score: e.scoreValue, quote: e.evidenceQuote })),
    conditionalFindings: [
      ...conditional.warnings.map((w) => w.message),
      ...conditional.reviewTriggers.map((t) => t.message),
    ],
  });

  const call = await stageCall({ sermonId: run.sermonId, runId, stage: "audit", model, system, user, version });
  if (!call.ok) return { ok: false, runId, stage: "audit", error: call.error };

  const parsed = parseAuditStageResponse(call.extracted);
  if (!parsed.success) {
    const msg = await recordSchemaFailure({
      sermonId: run.sermonId, runId, stage: "audit", model, version,
      rawContent: call.raw.content, extracted: call.extracted, issues: parsed.issues,
      normalizations: parsed.normalizations, meta: call.meta,
    });
    return { ok: false, runId, stage: "audit", error: msg };
  }
  const audit = parsed.data;

  // B4 — trava determinística: sugestão de mudança (score, classificação ou
  // evidência) NUNCA passa sem revisão humana, mesmo com confiança alta. Vale
  // para os arrays tipados novos e para o legado suggestedCorrections. O texto
  // cru do modelo permanece em rawResponseText; o parecer registra a regra.
  const actionable =
    audit.scoreIssues.length +
    audit.classificationIssues.length +
    audit.evidenceIssues.length +
    audit.suggestedCorrections.length;
  if (actionable > 0) {
    audit.needsHumanReview = true;
    if (audit.auditStatus === "approved") audit.auditStatus = "approved_with_warnings";
    const parts = [
      audit.scoreIssues.length ? `${audit.scoreIssues.length} de score` : null,
      audit.classificationIssues.length ? `${audit.classificationIssues.length} de classificação` : null,
      audit.evidenceIssues.length ? `${audit.evidenceIssues.length} de evidência` : null,
      audit.suggestedCorrections.length ? `${audit.suggestedCorrections.length} correção(ões) legada(s)` : null,
    ].filter(Boolean);
    audit.reviewReason = [
      audit.reviewReason,
      `auditoria apontou ${parts.join(", ")} — decisão humana obrigatória`,
    ]
      .filter(Boolean)
      .join("; ");
  }

  const attemptId = await recordStageAttempt({
    sermonId: run.sermonId, runId, stage: "audit", model, status: "SUCCESS", promptVersion: version,
    extras: {
      rawResponseText: call.raw.content,
      extractedJson: JSON.stringify(parsed.data),
      evidenceValidationJson: JSON.stringify(audit),
      openrouterMetaJson: call.meta,
    },
  });

  // A auditoria NUNCA altera scores — apenas eleva needsHumanReview e anota o
  // parecer. O run é finalizado (completed / done).
  const auditNeedsReview =
    audit.needsHumanReview ||
    audit.auditStatus === "needs_adjustment" ||
    audit.auditStatus === "human_review_required" ||
    audit.auditStatus === "rejected";

  const existing = await prisma.sermonAnalysis.findUnique({
    where: { sermonId: run.sermonId },
    select: { needsHumanReview: true, reviewReason: true },
  });
  if (auditNeedsReview) {
    const auditReason = `auditoria: ${audit.auditStatus}${audit.reviewReason ? ` — ${audit.reviewReason}` : ""}`;
    await prisma.sermonAnalysis.update({
      where: { sermonId: run.sermonId },
      data: {
        needsHumanReview: true,
        reviewReason: [existing?.reviewReason, auditReason].filter(Boolean).join("; "),
      },
    });
  }

  await prisma.analysisRun.update({
    where: { id: runId },
    data: { currentStage: "done", status: "completed", completedAt: new Date() },
  });

  return { ok: true, runId, stage: "audit", attemptId };
}

// ── Driver genérico ──────────────────────────────────────────────────────────
// Registro de executores por etapa; as etapas B–E entram nos Commits 4–7.
type StageRunner = (runId: string, modelOverride?: string) => Promise<StageResult>;
const STAGE_RUNNERS: Partial<Record<PipelineStage, StageRunner>> = {
  structure: runStructureStage,
  interpretation: runInterpretationStage,
  formative: runFormativeStage,
  evidence: runEvidenceStage,
  audit: runAuditStage,
};

export function registerStageRunner(stage: PipelineStage, runner: StageRunner) {
  STAGE_RUNNERS[stage] = runner;
}

// Executa as etapas pendentes do run, em ordem, parando na primeira falha ou
// na primeira etapa ainda não implementada.
export async function runPipeline(sermonId: string, model: string, requestedBy?: string): Promise<RunResult> {
  const started = await startRun(sermonId, model, requestedBy);
  if (!started.ok) return { ok: false, runId: "", sermonId, completedStages: [], error: started.error };
  return await resumeRun(started.runId, model);
}

export interface StepResult {
  ok: boolean;
  runId: string;
  ranStage?: PipelineStage;
  nextStage: PipelineStage | null; // próxima etapa pendente (null = pipeline completo)
  done: boolean;
  error?: string;
}

// Executa EXATAMENTE UMA etapa pendente e retorna — para o cliente conduzir o
// loop mostrando progresso por etapa (cada requisição HTTP = 1 chamada de IA,
// dentro do limite de timeout). Idempotente: etapas já feitas são puladas.
export async function advanceRun(runId: string, modelOverride?: string): Promise<StepResult> {
  const run = await prisma.analysisRun.findUnique({ where: { id: runId }, select: { id: true } });
  if (!run) return { ok: false, runId, nextStage: null, done: false, error: "run não encontrado" };

  for (const stage of PIPELINE_STAGES) {
    const runner = STAGE_RUNNERS[stage];
    if (!runner) return { ok: false, runId, nextStage: stage, done: false, error: `etapa ${stage} não implementada` };
    const res = await runner(runId, modelOverride);
    if (res.skipped) continue; // já feita — tenta a próxima
    if (!res.ok) return { ok: false, runId, ranStage: stage, nextStage: stage, done: false, error: res.error };
    // Rodou esta etapa com sucesso — descobre a próxima pendente sem executá-la.
    const idx = PIPELINE_STAGES.indexOf(stage);
    const next = PIPELINE_STAGES[idx + 1] ?? null;
    return { ok: true, runId, ranStage: stage, nextStage: next, done: next === null };
  }
  // Todas as etapas já estavam feitas.
  return { ok: true, runId, nextStage: null, done: true };
}

// ── Execução em segundo plano + snapshot de status ──────────────────────────
// Etapas longas (a estrutura pode levar 3–5 min no Sonnet) NÃO seguram uma
// conexão HTTP aberta: o servidor roda o pipeline em background e o cliente
// faz polling do status (getRunSnapshot). Vale para deploy self-hosted
// (`next start`), onde o processo Node é de vida longa.
const ACTIVE_RUNS = new Set<string>();

export function launchRunInBackground(runId: string, modelOverride?: string): { launched: boolean } {
  if (ACTIVE_RUNS.has(runId)) return { launched: false };
  ACTIVE_RUNS.add(runId);
  void (async () => {
    try {
      let guard = 0;
      // advanceRun roda UMA etapa por vez; loop até done/falha (máx. 8 por segurança)
      while (guard++ < 8) {
        const step = await advanceRun(runId, modelOverride);
        if (!step.ok || step.done) break;
      }
    } catch (e) {
      await failRun(runId, `background: ${e instanceof Error ? e.message : String(e)}`).catch(() => {});
    } finally {
      ACTIVE_RUNS.delete(runId);
    }
  })();
  return { launched: true };
}

export interface RunSnapshot {
  ok: boolean;
  runId: string;
  status: string; // running | completed | failed | superseded
  currentStage: string | null;
  processing: boolean; // background ativo neste processo
  stagesDone: number; // 0–5
  stages: Record<PipelineStage, boolean>;
  failReason: string | null;
  lastError: string | null; // último problema registrado (ex.: gap de evidência)
  totalTokens: number | null;
  totalCostUsd: number | null;
  error?: string;
}

export async function getRunSnapshot(runId: string): Promise<RunSnapshot> {
  const run = await prisma.analysisRun.findUnique({
    where: { id: runId },
    include: {
      structure: { select: { id: true } },
      interpretation: { select: { id: true } },
      formative: { select: { id: true } },
    },
  });
  if (!run) {
    return {
      ok: false, runId, status: "unknown", currentStage: null, processing: false,
      stagesDone: 0, stages: { structure: false, interpretation: false, formative: false, evidence: false, audit: false },
      failReason: null, lastError: null, totalTokens: null, totalCostUsd: null, error: "run não encontrado",
    };
  }
  const [evidenceCount, auditAttempt, lastFailedAttempt] = await Promise.all([
    prisma.sermonEvidence.count({ where: { analysisRunId: runId } }),
    prisma.codingAttempt.findFirst({ where: { analysisRunId: runId, attemptType: "AUDIT", status: "SUCCESS" }, select: { id: true } }),
    prisma.codingAttempt.findFirst({
      where: { analysisRunId: runId, status: { not: "SUCCESS" } },
      orderBy: { createdAt: "desc" },
      select: { status: true, failStage: true, businessRuleIssuesJson: true },
    }),
  ]);
  const stages: Record<PipelineStage, boolean> = {
    structure: Boolean(run.structure),
    interpretation: Boolean(run.interpretation),
    formative: Boolean(run.formative),
    evidence: evidenceCount > 0,
    audit: Boolean(auditAttempt),
  };
  let lastError: string | null = null;
  if (lastFailedAttempt) {
    let detail = "";
    try {
      const issues = JSON.parse(lastFailedAttempt.businessRuleIssuesJson ?? "[]") as { message?: string }[];
      detail = issues.slice(0, 2).map((i) => i.message).filter(Boolean).join("; ");
    } catch { /* ignore */ }
    lastError = `${lastFailedAttempt.failStage ?? lastFailedAttempt.status}${detail ? ` — ${detail}` : ""}`;
  }
  return {
    ok: true,
    runId,
    status: run.status,
    currentStage: run.currentStage,
    processing: ACTIVE_RUNS.has(runId),
    stagesDone: Object.values(stages).filter(Boolean).length,
    stages,
    failReason: run.failReason,
    lastError,
    totalTokens: run.totalTokens,
    totalCostUsd: run.totalCostUsd,
  };
}

export async function resumeRun(runId: string, modelOverride?: string): Promise<RunResult> {
  const run = await prisma.analysisRun.findUnique({ where: { id: runId }, select: { sermonId: true } });
  if (!run) return { ok: false, runId, sermonId: "", completedStages: [], error: "run não encontrado" };

  const completed: PipelineStage[] = [];
  for (const stage of PIPELINE_STAGES) {
    const runner = STAGE_RUNNERS[stage];
    if (!runner) {
      // Etapa ainda não implementada: para aqui SEM marcar falha (retomável).
      return { ok: true, runId, sermonId: run.sermonId, completedStages: completed, stoppedAt: stage };
    }
    const res = await runner(runId, modelOverride);
    if (!res.ok) {
      return { ok: false, runId, sermonId: run.sermonId, completedStages: completed, stoppedAt: stage, error: res.error };
    }
    completed.push(stage);
  }
  return { ok: true, runId, sermonId: run.sermonId, completedStages: completed };
}
