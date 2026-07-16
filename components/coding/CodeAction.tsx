"use client";

// Ação por pregação: enfileirar UMA pregação para codificação/recodificação
// (plano v4 — seleção específica no acervo). Usa o modelo preferido salvo;
// para escolher modelo/etapas, use o painel na página da pregação.
import { useState } from "react";

export default function CodeAction({
  sermonId,
  analysisStatus,
}: {
  sermonId: string;
  analysisStatus: string | null; // null | "pending" | "ai_coded" | "reviewed"
}) {
  const [state, setState] = useState<"idle" | "busy" | "queued" | "error">("idle");
  const [error, setError] = useState<string | null>(null);

  const isRecode = analysisStatus === "ai_coded" || analysisStatus === "reviewed";
  const label = isRecode ? "recodificar" : "codificar";

  const act = async () => {
    if (state === "busy" || state === "queued") return;
    if (analysisStatus === "reviewed") {
      const ok = window.confirm(
        "Esta pregação já foi REVISADA por humano.\n\nRecodificar cria uma análise nova (a revisão anterior fica preservada no histórico) e a pregação volta para a fila de revisão humana.\n\nContinuar?"
      );
      if (!ok) return;
    }
    setState("busy");
    setError(null);
    try {
      const res = await fetch("/api/coding/queue", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sermonIds: [sermonId], force: isRecode }),
      });
      const d = await res.json();
      if (!res.ok || d.error) throw new Error(d.error ?? "falha ao enfileirar");
      setState("queued");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setState("error");
    }
  };

  if (state === "queued") return <span className="text-xs text-green-700">na fila ✓</span>;
  return (
    <span className="inline-flex items-center gap-1">
      <button
        onClick={act}
        disabled={state === "busy"}
        className="rounded border border-hairline px-2 py-0.5 text-xs text-secondary hover:bg-background disabled:opacity-40"
        title={
          isRecode
            ? "Cria um run novo com o modelo preferido atual (o anterior fica no histórico). Modelo por etapa: página da pregação."
            : "Envia para a fila de codificação com o modelo preferido atual."
        }
      >
        {state === "busy" ? "…" : label}
      </button>
      {error && <span className="text-[10px] text-red-700" title={error}>✗</span>}
    </span>
  );
}
