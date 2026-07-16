"use client";

// Recodificação seletiva com escolha de modelo (plano v4): cria um run NOVO
// (o anterior fica no histórico, imutável). Para pregação revisada, exige
// confirmação explícita — a revisão anterior permanece registrada e a
// pregação volta para a fila de revisão humana.
import { useState } from "react";
import ModelSelector from "@/components/coding/ModelSelector";

const STAGES = [
  ["structure", "A · Estrutura"],
  ["interpretation", "B · Interpretação"],
  ["formative", "C · Formação"],
  ["evidence", "D · Evidências"],
  ["audit", "E · Auditoria"],
] as const;

export default function RecodePanel({
  sermonId,
  analysisStatus,
}: {
  sermonId: string;
  analysisStatus: string | null;
}) {
  const [open, setOpen] = useState(false);
  const [model, setModel] = useState("");
  const [stageModels, setStageModels] = useState<Record<string, string>>({});
  const [state, setState] = useState<"idle" | "busy" | "queued" | "error">("idle");
  const [error, setError] = useState<string | null>(null);

  const isRecode = analysisStatus === "ai_coded" || analysisStatus === "reviewed";

  const act = async () => {
    if (!model || state === "busy") return;
    if (analysisStatus === "reviewed") {
      const ok = window.confirm(
        "Esta pregação já foi REVISADA por humano.\n\nRecodificar cria uma análise nova (a revisão anterior fica preservada no histórico) e a pregação volta para a fila de revisão humana.\n\nContinuar?"
      );
      if (!ok) return;
    }
    setState("busy");
    setError(null);
    try {
      const active = Object.fromEntries(Object.entries(stageModels).filter(([, v]) => v));
      const res = await fetch("/api/coding/queue", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sermonIds: [sermonId],
          model,
          force: isRecode,
          ...(Object.keys(active).length ? { stageModels: active } : {}),
        }),
      });
      const d = await res.json();
      if (!res.ok || d.error) throw new Error(d.error ?? "falha ao enfileirar");
      setState("queued");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setState("error");
    }
  };

  return (
    <div className="rounded-xl border border-hairline bg-surface p-4 space-y-3">
      <button onClick={() => setOpen((o) => !o)} className="text-sm font-medium text-secondary">
        {open ? "▾" : "▸"} {isRecode ? "Recodificar com outro modelo" : "Codificar esta pregação"}
      </button>
      {open && (
        <>
          <div className="flex flex-wrap items-end gap-3">
            <label className="text-sm">
              <span className="block text-xs text-muted mb-1">Modelo principal</span>
              <ModelSelector value={model} onChange={setModel} preferredTag="recomendado_para_codificacao" disabled={state === "busy"} />
            </label>
            <button
              onClick={act}
              disabled={!model || state === "busy" || state === "queued"}
              className="rounded-lg bg-foreground text-background px-4 py-1.5 text-sm disabled:opacity-40"
            >
              {state === "busy" ? "enviando…" : state === "queued" ? "na fila ✓" : "Enviar para a fila"}
            </button>
          </div>
          <details>
            <summary className="cursor-pointer text-xs text-muted">Modelo por etapa (avançado)</summary>
            <div className="mt-2 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {STAGES.map(([stage, label]) => (
                <label key={stage} className="text-sm">
                  <span className="block text-xs text-muted mb-1">{label}</span>
                  <ModelSelector
                    value={stageModels[stage] ?? ""}
                    onChange={(v) => setStageModels((s) => ({ ...s, [stage]: v }))}
                    preferredTag="recomendado_para_codificacao"
                    disabled={state === "busy"}
                  />
                </label>
              ))}
            </div>
          </details>
          <p className="text-[11px] text-muted">
            Cria um run novo — o anterior fica preservado no Histórico. Acompanhe o progresso em{" "}
            <a href="/coding" className="underline">/coding</a>.
            {analysisStatus === "reviewed" && " Pregação revisada: a recodificação pede confirmação e a revisão anterior permanece registrada."}
          </p>
          {error && <p className="text-xs text-red-700">{error}</p>}
        </>
      )}
    </div>
  );
}
