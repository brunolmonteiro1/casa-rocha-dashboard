"use client";

// Página de codificação por IA via OpenRouter: escolha de modelo, fila com
// progresso, falhas com re-tentativa e fila de revisão humana.

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import SuggestionsPanel from "@/components/coding/SuggestionsPanel";
import ModelSelector, { type ModelInfo as CatalogModel } from "@/components/coding/ModelSelector";

interface PendingItem {
  id: string;
  title: string;
  year: number | null;
  series: string | null;
  aiError: string | null;
  latestAttemptId: string | null;
}
interface ReviewItem {
  id: string;
  title: string;
  model: string | null;
  confidence: string | null;
}
interface Status {
  hasApiKey: boolean;
  pending: PendingItem[];
  counts: { pending: number; coded: number; reviewed: number; failed: number };
  reviewQueue: ReviewItem[];
  model: string;
  suggestedModels: string[];
}
interface LogEntry {
  title: string;
  ok: boolean;
  detail: string;
}
interface QueueSnap {
  counts: { queued: number; running: number; done: number; needs_review: number; failed: number };
  processing: boolean;
  current: { title: string; stagesDone: number; currentStage: string | null; costUsd: number | null } | null;
  totalCostUsd: number;
  attention?: { sermonId: string; title: string; status: string; model: string | null; lastError: string | null }[];
}

export default function CodingPage() {
  const [status, setStatus] = useState<Status | null>(null);
  const [models, setModels] = useState<CatalogModel[]>([]);
  const [model, setModel] = useState("");
  const [batch, setBatch] = useState(5);
  const [running, setRunning] = useState(false);
  const [usePipeline, setUsePipeline] = useState(true);
  const [log, setLog] = useState<LogEntry[]>([]);
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [stageMsg, setStageMsg] = useState("");
  const [queue, setQueue] = useState<QueueSnap | null>(null);
  const [enqueuing, setEnqueuing] = useState(false);
  // Bloco C — modelo por etapa (vazio = usa o modelo principal em tudo)
  const [stageModels, setStageModels] = useState<Record<string, string>>({});
  const stopRef = useRef(false);

  const STAGE_LABEL: Record<string, string> = {
    structure: "estrutura",
    interpretation: "interpretação",
    formative: "formação/scores",
    evidence: "evidências",
    audit: "auditoria",
    done: "concluída",
    iniciando: "iniciando",
  };

  const refresh = useCallback(async () => {
    const res = await fetch("/api/coding/status");
    const data: Status = await res.json();
    setStatus(data);
    setModel((m) => m || data.model);
  }, []);

  const refreshQueue = useCallback(async () => {
    try {
      const res = await fetch("/api/coding/queue");
      setQueue(await res.json());
    } catch {
      /* ignore */
    }
  }, []);

  useEffect(() => {
    refresh();
    refreshQueue();
    fetch("/api/coding/models")
      .then((r) => r.json())
      .then((d) => setModels(d.models ?? []))
      .catch(() => {});
  }, [refresh, refreshQueue]);

  // Polling da fila (estado vive no servidor — a página pode ser fechada).
  // Enquanto a fila trabalha, os contadores do topo (status) também são
  // repuxados — sem isso ficavam congelados no valor do carregamento inicial.
  useEffect(() => {
    const active = queue && (queue.processing || queue.counts.queued > 0 || queue.counts.running > 0);
    const tick = () => {
      refreshQueue();
      if (active) refresh();
    };
    const interval = setInterval(tick, active ? 4000 : 15000);
    return () => clearInterval(interval);
  }, [queue, refreshQueue, refresh]);

  // Ao esvaziar a fila (transição ativa → ociosa), um último refresh dos contadores.
  const wasActiveRef = useRef(false);
  useEffect(() => {
    const active = Boolean(queue && (queue.processing || queue.counts.queued > 0 || queue.counts.running > 0));
    if (wasActiveRef.current && !active) refresh();
    wasActiveRef.current = active;
  }, [queue, refresh]);

  // Enfileira pregações para o worker interno. Não segura o navegador: dispara e
  // o processamento continua no servidor mesmo se a aba for fechada.
  const sendToQueue = async (all: boolean) => {
    if (!model || enqueuing) return;
    setEnqueuing(true);
    try {
      const activeStageModels = Object.fromEntries(Object.entries(stageModels).filter(([, v]) => v));
      const stagePayload = Object.keys(activeStageModels).length > 0 ? { stageModels: activeStageModels } : {};
      const res = await fetch("/api/coding/queue", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          all
            ? { all: true, model, ...stagePayload }
            : { all: true, limit: batch === -1 ? undefined : batch, model, ...stagePayload }
        ),
      });
      const data = await res.json();
      setQueue(data);
      await refresh();
    } catch {
      /* ignore */
    } finally {
      setEnqueuing(false);
    }
  };

  const run = async (onlyFailed: boolean) => {
    if (!status || running) return;
    const queue = status.pending
      .filter((p) => (onlyFailed ? p.aiError : true))
      .slice(0, batch === -1 ? undefined : batch);
    if (queue.length === 0) return;

    setRunning(true);
    stopRef.current = false;
    setLog([]);
    // No pipeline v3 a barra anda por ETAPA (5 por pregação); no v1, por pregação.
    setProgress({ done: 0, total: queue.length * (usePipeline ? 5 : 1) });

    let baseDone = 0; // etapas/pregações já concluídas nesta rodada
    for (const item of queue) {
      if (stopRef.current) break;
      try {
        if (usePipeline) {
          await runPipelinePolling(item, baseDone);
          baseDone += 5;
        } else {
          const res = await fetch("/api/coding/analyze", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ sermonId: item.id, model }),
          });
          const data = await res.json();
          setLog((l) => [
            {
              title: item.title,
              ok: data.ok,
              detail: data.ok
                ? `${data.scoresSaved} scores · ${data.evidenceSaved} evidências · confiança ${data.confidence}`
                : data.error ?? "erro",
            },
            ...l,
          ]);
          baseDone += 1;
        }
      } catch (e) {
        setLog((l) => [{ title: item.title, ok: false, detail: String(e) }, ...l]);
        baseDone += usePipeline ? 5 : 1;
      }
      setProgress((p) => ({ ...p, done: baseDone }));
      setStageMsg("");
    }
    setRunning(false);
    refresh();
  };

  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

  // POST curto (start / poll / resume). Requisições são RÁPIDAS: o pipeline roda
  // em segundo plano no servidor; aqui só disparamos e consultamos o snapshot.
  const postPipeline = async (body: Record<string, unknown>): Promise<Record<string, unknown>> => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 30_000);
    try {
      const res = await fetch("/api/coding/pipeline", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: ctrl.signal,
      });
      const text = await res.text();
      try {
        return JSON.parse(text);
      } catch {
        return { ok: false, error: `HTTP ${res.status} — resposta não-JSON (proxy/erro): ${text.slice(0, 120)}` };
      }
    } catch (e) {
      const aborted = e instanceof DOMException && e.name === "AbortError";
      return { ok: false, error: aborted ? "sem resposta em 30s (servidor/proxy)" : `falha de rede: ${String(e)}` };
    } finally {
      clearTimeout(timer);
    }
  };

  // Dispara o pipeline em background e faz POLLING do status a cada 3s — mostra
  // etapa corrente AO VIVO. Nenhuma requisição fica pendurada (evita timeouts).
  const STAGE_ORDER = ["structure", "interpretation", "formative", "evidence", "audit"];
  const runPipelinePolling = async (item: PendingItem, baseDone: number) => {
    setStageMsg(`${item.title}: criando análise…`);
    const start = await postPipeline({ sermonId: item.id, model });
    if (!start.ok || !start.runId) {
      setLog((l) => [{ title: item.title, ok: false, detail: String(start.error ?? "não foi possível iniciar") }, ...l]);
      return;
    }
    const runId = start.runId as string;
    let resumedOnce = false;
    let idleTicks = 0;

    while (!stopRef.current) {
      await sleep(3000);
      const snap = await postPipeline({ runId });
      if (!snap.ok) {
        setLog((l) => [{ title: item.title, ok: false, detail: String(snap.error ?? "erro no status") }, ...l]);
        return;
      }
      const stagesDone = Number(snap.stagesDone ?? 0);
      const processing = Boolean(snap.processing);
      const st = String(snap.status);
      const current = snap.currentStage ? STAGE_LABEL[String(snap.currentStage)] ?? String(snap.currentStage) : "…";
      setProgress((p) => ({ ...p, done: baseDone + stagesDone }));
      setStageMsg(
        `${item.title}: ${stagesDone}/5 etapas · ${processing ? `processando ${current}… (pode levar minutos)` : `em ${current}`}`
      );

      // Terminais
      if (st === "completed" || stagesDone >= 5) {
        setLog((l) => [{ title: item.title, ok: true, detail: `pipeline completo (5 etapas)${snap.totalCostUsd ? ` · ~US$${Number(snap.totalCostUsd).toFixed(2)}` : ""} — em revisão` }, ...l]);
        return;
      }
      if (st === "failed") {
        setLog((l) => [{ title: item.title, ok: false, detail: String(snap.failReason ?? snap.lastError ?? "falha") }, ...l]);
        return;
      }
      if (!processing && snap.lastError) {
        // Parou por gap de evidência / regra — precisa de reparo ou revisão humana
        const stg = STAGE_ORDER[stagesDone] ?? "etapa";
        setLog((l) => [{ title: item.title, ok: false, detail: `${STAGE_LABEL[stg] ?? stg}: ${snap.lastError}` }, ...l]);
        return;
      }
      if (!processing && st === "running" && stagesDone < 5) {
        // Nada rodando (ex.: processo reiniciou) — retoma uma vez; se persistir, aborta
        idleTicks++;
        if (!resumedOnce) {
          resumedOnce = true;
          await postPipeline({ runId, action: "resume", model });
        } else if (idleTicks > 3) {
          setLog((l) => [{ title: item.title, ok: false, detail: "processamento parado no servidor — retome pela página da pregação" }, ...l]);
          return;
        }
      } else {
        idleTicks = 0;
      }
    }
  };

  const priceOf = (id: string) => {
    const m = models.find((x) => x.id === id);
    if (!m || m.promptPrice == null) return null;
    return `$${m.promptPrice.toFixed(2)} / $${m.completionPrice?.toFixed(2) ?? "?"} por 1M tokens`;
  };

  if (!status) return <p className="text-sm text-muted">Carregando…</p>;

  return (
    <div className="space-y-6">
      <h1 className="text-xl font-semibold tracking-tight">Codificação por IA</h1>

      {!status.hasApiKey && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          <strong>Chave do OpenRouter não configurada.</strong> Defina{" "}
          <code className="font-mono">OPENROUTER_API_KEY</code> no arquivo <code className="font-mono">.env.deploy</code>{" "}
          (VPS) ou <code className="font-mono">.env</code> (local) e reinicie. Crie sua chave em{" "}
          <a href="https://openrouter.ai/keys" target="_blank" rel="noopener noreferrer" className="underline">openrouter.ai/keys</a>.
        </div>
      )}

      <div className="grid grid-cols-2 md:grid-cols-4 gap-4 text-center">
        {(
          [
            ["pendentes", status.counts.pending],
            ["codificadas (IA)", status.counts.coded],
            ["revisadas", status.counts.reviewed],
            ["com falha", status.counts.failed],
          ] as const
        ).map(([label, n]) => (
          <div key={label} className="rounded-xl border border-hairline bg-surface p-4">
            <div className="text-3xl font-semibold">{n}</div>
            <div className="text-sm text-secondary">{label}</div>
          </div>
        ))}
      </div>

      <section className="rounded-xl border border-hairline bg-surface p-4 space-y-3">
        <h2 className="text-sm font-medium text-secondary">Configuração da análise</h2>
        <div className="flex flex-wrap items-end gap-3">
          <label className="text-sm">
            <span className="block text-xs text-muted mb-1">Modelo do OpenRouter</span>
            <ModelSelector
              value={model}
              onChange={setModel}
              preferredTag="recomendado_para_codificacao"
              disabled={running}
            />
          </label>
          <label className="text-sm">
            <span className="block text-xs text-muted mb-1">Quantidade</span>
            <select
              value={batch}
              onChange={(e) => setBatch(Number(e.target.value))}
              className="rounded-lg border border-hairline bg-background px-2 py-1.5"
            >
              <option value={1}>1 (teste)</option>
              <option value={5}>5</option>
              <option value={10}>10</option>
              <option value={25}>25</option>
              <option value={-1}>todas as pendentes</option>
            </select>
          </label>
          <button
            onClick={() => sendToQueue(false)}
            disabled={!status.hasApiKey || !model || status.counts.pending === 0 || enqueuing}
            className="rounded-lg bg-foreground text-background px-4 py-1.5 text-sm disabled:opacity-40"
          >
            {enqueuing ? "enviando…" : `Enviar ${batch === -1 ? "todas" : batch} para a fila`}
          </button>
          {!running && (
            <button
              onClick={() => run(false)}
              disabled={!status.hasApiKey || !model || status.counts.pending === 0}
              className="rounded-lg border border-hairline px-4 py-1.5 text-sm"
              title="Roda no navegador (mantenha a aba aberta). Bom para testar 1."
            >
              testar agora (aba aberta)
            </button>
          )}
          {running && (
            <button
              onClick={() => { stopRef.current = true; }}
              className="rounded-lg border border-hairline px-4 py-1.5 text-sm"
            >
              Parar após a atual
            </button>
          )}
          {model && priceOf(model) && (
            <span className="text-xs text-muted">{priceOf(model)}</span>
          )}
        </div>
        <p className="text-[11px] text-muted">
          <strong>Enviar para a fila</strong> processa no servidor — você pode <strong>fechar o navegador</strong> e a
          codificação continua; reabra esta página para acompanhar. Ideal para lotes grandes (o corpus inteiro leva horas).
        </p>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={usePipeline} onChange={(e) => setUsePipeline(e.target.checked)} disabled={running} />
          <span>
            Pipeline multi-etapas (v3) — recomendado
            <span className="text-[11px] text-muted"> · reconstrói estrutura → interpreta → pontua → extrai evidência literal → audita (5–7 chamadas/pregação; o custo real por pregação aparece na fila e no histórico)</span>
          </span>
        </label>

        <details className="rounded-lg border border-hairline bg-background p-3">
          <summary className="cursor-pointer text-sm text-secondary">
            Modelo por etapa (avançado) — usar modelos diferentes em cada etapa do pipeline
          </summary>
          <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {(
              [
                ["structure", "A · Estrutura"],
                ["interpretation", "B · Interpretação"],
                ["formative", "C · Formação/scores"],
                ["evidence", "D · Evidências"],
                ["audit", "E · Auditoria"],
              ] as const
            ).map(([stage, label]) => (
              <label key={stage} className="text-sm">
                <span className="block text-xs text-muted mb-1">{label}</span>
                <ModelSelector
                  value={stageModels[stage] ?? ""}
                  onChange={(v) => setStageModels((s) => ({ ...s, [stage]: v }))}
                  preferredTag="recomendado_para_codificacao"
                  disabled={running}
                />
              </label>
            ))}
          </div>
          <p className="mt-2 text-[11px] text-muted">
            Vazio = usa o modelo principal. Ideia típica: modelo mais capaz em A–C (estrutura, interpretação,
            scores) e modelo econômico em D–E (evidências, auditoria). A escolha fica registrada no run.
          </p>
        </details>
        <p className="text-[11px] text-muted">
          Modelos mais fortes tendem a interpretar melhor contexto, tom, ironia, fundamentação bíblica e
          linha argumentativa. Modelos econômicos servem para triagem, mas exigem revisão humana mais cuidadosa.
        </p>
        <p className="text-[11px] text-muted">
          Cada pregação é analisada individualmente (prompt com regras metodológicas + régua 0–5 + transcrição).
          A resposta só é salva se passar na validação: JSON íntegro, scores 0–5, score ≥4 com evidência,
          e evidência <strong>localizada literalmente na transcrição</strong> — citação que não existe é rejeitada.
        </p>
      </section>

      {queue && (queue.processing || queue.counts.queued > 0 || queue.counts.running > 0 || queue.counts.done > 0 || queue.counts.needs_review > 0 || queue.counts.failed > 0) && (
        <section className="rounded-xl border border-hairline bg-surface p-4 space-y-3">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <h2 className="text-sm font-medium text-secondary">
              Fila de codificação (servidor){" "}
              <span className={`ml-1 inline-block h-2 w-2 rounded-full ${queue.processing ? "bg-green-500 animate-pulse" : "bg-muted"}`} />
            </h2>
            {queue.totalCostUsd > 0 && <span className="text-xs text-muted">custo acumulado ~US${queue.totalCostUsd.toFixed(2)}</span>}
          </div>
          {queue.counts.queued + queue.counts.running > 0 && (
            <p className="text-[11px] text-muted">
              Concorrência 1 (uma pregação por vez) · ~3–8 min por pregação · estimativa para as{" "}
              {queue.counts.queued + queue.counts.running} restantes: ~
              {Math.round(((queue.counts.queued + queue.counts.running) * 5) / 60) || "<1"}h
              {" "}({(queue.counts.queued + queue.counts.running) * 5} min no ritmo médio).
            </p>
          )}
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-center text-sm">
            {(
              [
                ["na fila", queue.counts.queued, ""],
                ["processando", queue.counts.running, "text-blue-700"],
                ["concluídas", queue.counts.done, "text-green-700"],
                ["p/ revisão", queue.counts.needs_review, "text-amber-700"],
                ["falharam", queue.counts.failed, "text-red-700"],
              ] as const
            ).map(([label, n, cls]) => (
              <div key={label} className="rounded-lg border border-hairline bg-background p-2">
                <div className={`text-xl font-semibold ${cls}`}>{n}</div>
                <div className="text-[11px] text-muted">{label}</div>
              </div>
            ))}
          </div>
          {queue.current ? (
            <div className="text-sm">
              <div className="flex items-center gap-2">
                <span className="inline-block h-2 w-2 rounded-full bg-blue-500 animate-pulse" />
                <span className="flex-1 truncate" title={queue.current.title}>{queue.current.title}</span>
                <span className="text-xs text-muted">
                  {queue.current.stagesDone}/5 · {STAGE_LABEL[queue.current.currentStage ?? ""] ?? queue.current.currentStage ?? "…"}
                </span>
              </div>
              <div className="mt-1 h-2 rounded bg-background overflow-hidden">
                <div className="h-full rounded transition-all" style={{ width: `${(queue.current.stagesDone / 5) * 100}%`, background: "var(--series-1)" }} />
              </div>
            </div>
          ) : queue.counts.queued > 0 ? (
            <p className="text-xs text-muted">Aguardando o worker pegar o próximo item…</p>
          ) : (
            <p className="text-xs text-muted">Fila ociosa.</p>
          )}
          {(queue.attention?.length ?? 0) > 0 && (
            <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 space-y-2">
              <p className="text-xs font-medium text-amber-900">
                Paradas aguardando decisão ({queue.attention!.length}) — o pipeline interrompeu por regra
                metodológica (ex.: score alto sem evidência localizável) ou falha:
              </p>
              <ul className="space-y-1.5">
                {queue.attention!.map((a) => (
                  <li key={a.sermonId} className="text-xs flex flex-wrap items-center gap-2">
                    <a href={`/sermons/${a.sermonId}`} className="font-medium underline">{a.title}</a>
                    {a.model && <span className="font-mono text-muted">{a.model}</span>}
                    <span className="text-amber-800 basis-full sm:basis-auto sm:flex-1">{a.lastError ?? a.status}</span>
                    <button
                      onClick={async () => {
                        await fetch("/api/coding/queue", {
                          method: "POST",
                          headers: { "Content-Type": "application/json" },
                          body: JSON.stringify({ sermonIds: [a.sermonId], model: model || undefined }),
                        });
                        refreshQueue();
                      }}
                      className="rounded border border-amber-300 px-2 py-0.5"
                      title="Reenfileira: retoma o run da etapa em que parou (ou cria um novo)"
                    >
                      re-enviar
                    </button>
                  </li>
                ))}
              </ul>
              <p className="text-[11px] text-amber-800">
                “Lacuna de evidência” significa que o modelo deu score alto mas não citou prova literal
                localizável — reenviar tenta de novo; recodificar com um modelo mais capaz costuma resolver;
                ou revise/ajuste manualmente na página da pregação.
              </p>
            </div>
          )}
          <p className="text-[11px] text-muted">
            Você pode fechar esta página — o processamento continua no servidor. Itens marcados{" "}
            <span className="text-amber-700">p/ revisão</span> aparecem na fila de revisão humana abaixo; use{" "}
            <strong>Re-enviar</strong> em Falhas para tentar de novo.
          </p>
        </section>
      )}

      {(running || log.length > 0) && (
        <section className="rounded-xl border border-hairline bg-surface p-4 space-y-2">
          <div className="flex items-center gap-3">
            <h2 className="text-sm font-medium text-secondary">Progresso (teste no navegador)</h2>
            <div className="flex-1 h-2 rounded bg-background overflow-hidden">
              <div
                className="h-full rounded transition-all"
                style={{
                  width: progress.total ? `${(progress.done / progress.total) * 100}%` : "0%",
                  background: "var(--series-1)",
                }}
              />
            </div>
            <span className="text-xs text-muted">{progress.done}/{progress.total}</span>
          </div>
          {stageMsg && <p className="text-xs text-secondary">{stageMsg}</p>}
          <ul className="max-h-64 overflow-y-auto text-sm space-y-1">
            {log.map((e, i) => (
              <li key={i} className="flex gap-2 border-b border-hairline last:border-0 py-1">
                <span>{e.ok ? "✅" : "❌"}</span>
                <span className="flex-1 truncate" title={e.title}>{e.title}</span>
                <span className={`text-xs ${e.ok ? "text-secondary" : "text-red-700"}`}>{e.detail}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <SuggestionsPanel />

      <section className="rounded-xl border border-hairline bg-surface p-4">
        <h2 className="text-sm font-medium text-secondary mb-2">
          Fila de revisão humana ({status.reviewQueue.length})
        </h2>
        {status.reviewQueue.length === 0 ? (
          <p className="text-sm text-muted">Nenhuma pregação aguardando revisão.</p>
        ) : (
          <ul className="text-sm space-y-1">
            {status.reviewQueue.map((r) => (
              <li key={r.id} className="flex flex-wrap gap-2 items-center border-b border-hairline last:border-0 py-1">
                <Link href={`/coding/review/${r.id}`} className="flex-1 hover:underline">{r.title}</Link>
                <span className="text-xs text-muted font-mono">{r.model}</span>
                <span className="text-xs text-muted">confiança {r.confidence ?? "?"}</span>
                <Link href={`/coding/review/${r.id}`} className="rounded border border-hairline px-2 py-0.5 text-xs">
                  revisar →
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>

      {status.counts.failed > 0 && (
        <section className="rounded-xl border border-hairline bg-surface p-4">
          <h2 className="text-sm font-medium text-secondary mb-2">Falhas ({status.counts.failed})</h2>
          <ul className="text-sm space-y-1">
            {status.pending.filter((p) => p.aiError).map((p) => (
              <li key={p.id} className="border-b border-hairline last:border-0 py-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="font-medium">{p.title}</span>
                  {p.latestAttemptId && (
                    <Link href={`/coding/attempts/${p.latestAttemptId}`} className="text-xs underline text-secondary">
                      ver resposta da IA
                    </Link>
                  )}
                </div>
                <p className="text-xs text-red-700">{p.aiError}</p>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
