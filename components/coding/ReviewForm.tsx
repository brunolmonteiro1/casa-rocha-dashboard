"use client";

// Revisão humana side-by-side (PIPELINE.md §5): transcrição com evidências
// destacadas à esquerda; scores e campos editáveis à direita.

import Link from "next/link";
import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { SCORE_FIELDS } from "@/lib/coding/score-fields";

interface EvidenceItem {
  id: string;
  field: string;
  quote: string;
  comment: string | null;
  start: number | null;
  end: number | null;
  scoreValue: number | null;
}

// Integridade da cadeia run → projeção → página (A4/A5): a aprovação só é
// liberada quando o que está na tela comprovadamente reflete o run atual.
export interface ReviewIntegrity {
  runStatus: string; // running | completed | failed | superseded
  scoresLoaded: boolean;
  expected: number;
  numeric: number;
  nullCount: number;
  missingKeys: string[];
  mismatchFields: string[];
  evidenceCount: number;
  realCalls: number;
  totalCostUsd: number | null;
}

// Parecer persistido da Etapa E do run atual (auditoria semântica do pipeline).
export interface StageAuditSummary {
  model: string;
  auditStatus: string;
  confidence: string;
  needsHumanReview: boolean;
  reviewReason: string | null;
  issues: { severity: string; field: string; description: string }[];
  // Etapa E tipada (auditor independente): sugestões acionáveis por tipo.
  scoreIssues?: { field: string; currentScore: number | null; suggestedRange: [number, number] | null; reason: string }[];
  classificationIssues?: { field: string; currentValue: string | null; suggestedValue: string | null; reason: string }[];
  evidenceIssues?: { field: string; issue: string }[];
  coverageIssues?: { area: string; issue: string }[];
}

export default function ReviewForm({
  sermon,
  analysis,
  scores: initialScores,
  evidence,
  nextId,
  integrity = null,
  stageAudit = null,
}: {
  sermon: { id: string; title: string; series: string | null; year: number | null; youtubeUrl: string | null; transcriptText: string };
  analysis: {
    status: string;
    aiModel: string | null;
    confidence: string | null;
    mainTheme: string | null;
    biblicalMainText: string | null;
    sermonType: string | null;
    doctrineMain: string | null;
    ontologicalVsPragmatic: string | null;
    applicationMode: string | null;
    discourseMode: string | null;
    criticTarget: string | null;
    criticTone: string | null;
    healthyOrDemobilizingCritique: string | null;
    needsHumanReview: boolean;
    reviewReason: string | null;
    sensitivityLevel: string | null;
    summary3Lines: string | null;
    mainApplication: string | null;
    possibleFormativeGap: string | null;
  };
  scores: Record<string, number | null>;
  evidence: EvidenceItem[];
  nextId: string | null;
  integrity?: ReviewIntegrity | null;
  stageAudit?: StageAuditSummary | null;
}) {
  const router = useRouter();
  const [scores, setScores] = useState(initialScores);
  const [reviewedBy, setReviewedBy] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [focusEvidence, setFocusEvidence] = useState<string | null>(null);

  const dirty = useMemo(
    () => JSON.stringify(scores) !== JSON.stringify(initialScores),
    [scores, initialScores]
  );

  // Divide a transcrição em segmentos com <mark> nas evidências
  const segments = useMemo(() => {
    const marks = evidence
      .filter((e) => e.start != null && e.end != null && e.end! > e.start!)
      .sort((a, b) => a.start! - b.start!);
    const out: { text: string; ev?: EvidenceItem }[] = [];
    let pos = 0;
    for (const m of marks) {
      if (m.start! > pos) out.push({ text: sermon.transcriptText.slice(pos, m.start!) });
      if (m.start! >= pos) {
        out.push({ text: sermon.transcriptText.slice(m.start!, m.end!), ev: m });
        pos = m.end!;
      }
    }
    out.push({ text: sermon.transcriptText.slice(pos) });
    return out;
  }, [evidence, sermon.transcriptText]);

  const act = async (action: "approve" | "adjust" | "reject") => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/coding/review", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sermonId: sermon.id,
          action: action === "approve" && dirty ? "adjust" : action,
          reviewedBy: reviewedBy || undefined,
          scores: dirty ? scores : undefined,
        }),
      });
      const data = await res.json();
      if (!data.ok) throw new Error(data.error ?? "erro");
      if (nextId) router.push(`/coding/review/${nextId}`);
      else router.push("/coding");
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const byAxis = useMemo(() => {
    const groups = new Map<string, typeof SCORE_FIELDS>();
    for (const f of SCORE_FIELDS) {
      const list = groups.get(f.axis) ?? [];
      list.push(f);
      groups.set(f.axis, list);
    }
    return [...groups.entries()];
  }, []);

  const fieldLabel = (field: string) =>
    SCORE_FIELDS.find((f) => f.field === field)?.label ?? field;

  // A5: motivos que bloqueiam a aprovação (dados exibidos ≠ run atual).
  const blockReasons: string[] = [];
  if (integrity) {
    if (!integrity.scoresLoaded) blockReasons.push("scores não carregados do banco");
    if (integrity.missingKeys.length > 0)
      blockReasons.push(`${integrity.missingKeys.length} campo(s) de score ausentes no run (chave ausente ≠ null)`);
    if (integrity.mismatchFields.length > 0)
      blockReasons.push(`projeção divergente do run em: ${integrity.mismatchFields.slice(0, 4).join(", ")}${integrity.mismatchFields.length > 4 ? "…" : ""}`);
    if (integrity.runStatus !== "completed")
      blockReasons.push(`run atual não concluído (status: ${integrity.runStatus})`);
  }
  const approveBlocked = blockReasons.length > 0;

  const auditApprovedWithCaveat =
    stageAudit && stageAudit.auditStatus === "approved" && (analysis.needsHumanReview || stageAudit.needsHumanReview);

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div>
          <Link href="/coding" className="text-sm text-secondary underline">← fila de codificação</Link>
          <h1 className="text-lg font-semibold tracking-tight">{sermon.title}</h1>
          <p className="text-xs text-muted">
            {sermon.series} · {sermon.year} · modelo: <span className="font-mono">{analysis.aiModel}</span> ·
            confiança da IA: {analysis.confidence ?? "?"}
            {analysis.status === "reviewed" && " · JÁ REVISADA"}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <input
            value={reviewedBy}
            onChange={(e) => setReviewedBy(e.target.value)}
            placeholder="seu nome (revisor)"
            className="rounded-lg border border-hairline bg-surface px-2 py-1.5 text-sm w-40"
          />
          <button
            onClick={() => act("approve")}
            disabled={busy || approveBlocked}
            title={approveBlocked ? `Aprovação bloqueada: ${blockReasons.join("; ")}` : undefined}
            className="rounded-lg bg-foreground text-background px-3 py-1.5 text-sm disabled:opacity-40"
          >
            {dirty ? "Salvar ajustes e aprovar" : "Aprovar"}
          </button>
          <button onClick={() => act("reject")} disabled={busy} className="rounded-lg border border-hairline px-3 py-1.5 text-sm">
            Rejeitar (volta à fila)
          </button>
        </div>
      </div>

      {error && <p className="text-sm text-red-700">{error}</p>}

      {/* Painel de integridade run → projeção → tela (A4/A5) */}
      {integrity && (
        <div
          className={`rounded-xl border p-3 text-xs flex flex-wrap items-center gap-x-4 gap-y-1 ${
            approveBlocked ? "border-red-200 bg-red-50 text-red-900" : "border-hairline bg-surface text-secondary"
          }`}
        >
          <span className="font-medium">Integridade do run atual:</span>
          <span>{integrity.numeric} scores numéricos</span>
          <span>{integrity.nullCount} null (não aplicável)</span>
          <span className={integrity.missingKeys.length ? "font-medium text-red-700" : ""}>
            {integrity.missingKeys.length} ausentes
          </span>
          <span>{integrity.evidenceCount} evidência(s) validada(s)</span>
          <span>{integrity.realCalls} chamada(s) de IA{integrity.totalCostUsd != null ? ` · ~US$${integrity.totalCostUsd.toFixed(2)}` : ""}</span>
          <span>run: {integrity.runStatus}</span>
          {approveBlocked && (
            <span className="basis-full font-medium">
              ⚠ Aprovação bloqueada: {blockReasons.join("; ")}. Recarregue a página; se persistir, recodifique ou use o reparo.
            </span>
          )}
        </div>
      )}

      {/* Parecer da auditoria semântica (Etapa E) do run atual */}
      {stageAudit && (
        <div className="rounded-xl border border-hairline bg-surface p-3 text-xs space-y-1">
          <p>
            <span className="font-medium">Auditoria do pipeline (Etapa E · {stageAudit.model}):</span>{" "}
            <strong className={stageAudit.auditStatus === "approved" ? "text-green-700" : "text-amber-700"}>
              {auditApprovedWithCaveat ? "aprovada com ressalvas" : stageAudit.auditStatus}
            </strong>{" "}
            · confiança {stageAudit.confidence}
          </p>
          {auditApprovedWithCaveat && (
            <p className="text-amber-800">
              A auditoria não acrescentou novos alertas, mas a revisão humana obrigatória já sinalizada permanece.
            </p>
          )}
          {stageAudit.reviewReason && <p className="text-muted">{stageAudit.reviewReason}</p>}
          {(stageAudit.scoreIssues?.length ?? 0) > 0 && (
            <div>
              <p className="font-medium text-amber-800">Scores questionados (sugestão — decisão sua):</p>
              <ul className="list-disc pl-4 space-y-0.5">
                {stageAudit.scoreIssues!.slice(0, 8).map((i, n) => (
                  <li key={n}>
                    <strong>{fieldLabel(i.field)}</strong>: atual {i.currentScore ?? "—"}
                    {i.suggestedRange ? ` → sugerido ${i.suggestedRange.join("–")}` : ""} — {i.reason}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {(stageAudit.classificationIssues?.length ?? 0) > 0 && (
            <div>
              <p className="font-medium text-amber-800">Classificações questionadas:</p>
              <ul className="list-disc pl-4 space-y-0.5">
                {stageAudit.classificationIssues!.slice(0, 6).map((i, n) => (
                  <li key={n}>
                    <strong>{i.field}</strong>: {i.currentValue || "—"} → {i.suggestedValue || "—"} — {i.reason}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {(stageAudit.evidenceIssues?.length ?? 0) > 0 && (
            <div>
              <p className="font-medium text-amber-800">Problemas de evidência:</p>
              <ul className="list-disc pl-4 space-y-0.5">
                {stageAudit.evidenceIssues!.slice(0, 6).map((i, n) => (
                  <li key={n}><strong>{fieldLabel(i.field)}</strong>: {i.issue}</li>
                ))}
              </ul>
            </div>
          )}
          {(stageAudit.coverageIssues?.length ?? 0) > 0 && (
            <div>
              <p className="font-medium text-amber-800">Cobertura / coerência:</p>
              <ul className="list-disc pl-4 space-y-0.5">
                {stageAudit.coverageIssues!.slice(0, 6).map((i, n) => (
                  <li key={n}><strong>{i.area}</strong>: {i.issue}</li>
                ))}
              </ul>
            </div>
          )}
          {stageAudit.issues.length > 0 && (
            <div>
              <p className="font-medium text-muted">Observações gerais:</p>
              <ul className="list-disc pl-4 space-y-0.5">
                {stageAudit.issues.slice(0, 6).map((i, n) => (
                  <li key={n}>
                    <span className={i.severity === "high" ? "text-red-700" : i.severity === "low" ? "text-muted" : "text-amber-700"}>
                      [{i.severity}]
                    </span>{" "}
                    {i.field ? `${fieldLabel(i.field)}: ` : ""}{i.description}
                  </li>
                ))}
              </ul>
            </div>
          )}
          <p className="text-[11px] text-muted">A auditoria apenas relata — nenhum score é alterado automaticamente. Qualquer sugestão de score/classificação/evidência força revisão humana.</p>
        </div>
      )}

      <div className="grid lg:grid-cols-2 gap-4">
        {/* ESQUERDA: transcrição com destaques */}
        <section className="rounded-xl border border-hairline bg-surface p-4">
          <h2 className="text-sm font-medium text-secondary mb-2">
            Transcrição — {evidence.length} evidência(s) destacada(s)
          </h2>
          <div className="max-h-[70vh] overflow-y-auto whitespace-pre-wrap text-sm leading-6 text-secondary">
            {segments.map((seg, i) =>
              seg.ev ? (
                <mark
                  key={i}
                  id={`ev-${seg.ev.id}`}
                  className={`rounded px-0.5 ${focusEvidence === seg.ev.id ? "bg-amber-300" : "bg-amber-100"}`}
                  title={`${fieldLabel(seg.ev.field)} (score ${seg.ev.scoreValue ?? "?"})`}
                >
                  {seg.text}
                </mark>
              ) : (
                <span key={i}>{seg.text}</span>
              )
            )}
          </div>
        </section>

        {/* DIREITA: análise e scores */}
        <section className="space-y-4">
          <div className="rounded-xl border border-hairline bg-surface p-4 text-sm space-y-1">
            <h2 className="text-sm font-medium text-secondary mb-1">Análise interpretativa (IA)</h2>
            {analysis.needsHumanReview && (
              <p className="rounded-lg border border-amber-200 bg-amber-50 p-2 text-xs text-amber-900 mb-2">
                ⚠ Marcada para revisão humana obrigatória: {analysis.reviewReason ?? "—"}
              </p>
            )}
            <p><span className="text-muted">Tema central:</span> {analysis.mainTheme}</p>
            <p><span className="text-muted">Texto bíblico:</span> {analysis.biblicalMainText ?? "—"}</p>
            <p><span className="text-muted">Tipo:</span> {analysis.sermonType} · <span className="text-muted">Modo discursivo:</span> {analysis.discourseMode ?? "—"}</p>
            <p><span className="text-muted">Doutrina:</span> {analysis.doctrineMain ?? "—"}</p>
            <p><span className="text-muted">Modo de aplicação (ser×fazer):</span> {analysis.applicationMode ?? analysis.ontologicalVsPragmatic}</p>
            {(analysis.criticTarget && analysis.criticTarget !== "nao_identificavel") && (
              <p><span className="text-muted">Crítica:</span> alvo {analysis.criticTarget?.replace(/_/g, " ")} · tom {analysis.criticTone?.replace(/_/g, " ")} · {analysis.healthyOrDemobilizingCritique?.replace(/_/g, " ")}</p>
            )}
            <p><span className="text-muted">Sensibilidade:</span> {analysis.sensitivityLevel ?? "—"}</p>
            <p><span className="text-muted">Resumo:</span> {analysis.summary3Lines}</p>
            {analysis.mainApplication && <p><span className="text-muted">Aplicação:</span> {analysis.mainApplication}</p>}
            {analysis.possibleFormativeGap && <p><span className="text-muted">Hipótese de lacuna:</span> {analysis.possibleFormativeGap}</p>}
          </div>

          <div className="rounded-xl border border-hairline bg-surface p-4">
            <h2 className="text-sm font-medium text-secondary mb-2">Evidências</h2>
            <ul className="space-y-2 max-h-48 overflow-y-auto">
              {evidence.map((e) => (
                <li key={e.id} className="text-xs border-l-2 pl-2" style={{ borderColor: "var(--series-1)" }}>
                  <button
                    className="text-left"
                    onMouseEnter={() => setFocusEvidence(e.id)}
                    onMouseLeave={() => setFocusEvidence(null)}
                    onClick={() => document.getElementById(`ev-${e.id}`)?.scrollIntoView({ block: "center", behavior: "smooth" })}
                  >
                    <span className="font-medium">{fieldLabel(e.field)}</span>{" "}
                    <span className="text-muted">(score {e.scoreValue ?? "?"})</span>
                    <p className="text-secondary">“{e.quote.slice(0, 160)}{e.quote.length > 160 ? "…" : ""}”</p>
                    {e.comment && <p className="text-muted">{e.comment}</p>}
                  </button>
                </li>
              ))}
            </ul>
          </div>

          <div className="rounded-xl border border-hairline bg-surface p-4">
            <h2 className="text-sm font-medium text-secondary mb-2">
              Scores 0–5 {dirty && <span className="text-amber-700">(ajustados — serão salvos como revisão humana)</span>}
            </h2>
            <p className="text-[11px] text-muted mb-2">“n/a” = null (não aplicável) — nunca é convertido em 0.</p>
            <div className="space-y-3 max-h-[40vh] overflow-y-auto pr-1">
              {byAxis.map(([axis, fields]) => (
                <div key={axis}>
                  <h3 className="text-xs font-medium text-muted mb-1">{axis}</h3>
                  <div className="grid grid-cols-1 gap-1">
                    {fields.map((f) => (
                      <label key={f.field} className="flex items-center gap-2 text-xs">
                        <span className="flex-1">{f.label}</span>
                        <select
                          value={scores[f.field] ?? ""}
                          onChange={(e) =>
                            setScores((s) => ({ ...s, [f.field]: e.target.value === "" ? null : Number(e.target.value) }))
                          }
                          className="rounded border border-hairline bg-background px-1 py-0.5 w-16"
                        >
                          <option value="">n/a</option>
                          {[0, 1, 2, 3, 4, 5].map((n) => (
                            <option key={n} value={n}>{n}</option>
                          ))}
                        </select>
                      </label>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
