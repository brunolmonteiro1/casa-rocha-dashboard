// Sinalização de corpus misto v1×v3 (promessa de lib/coding/versions.ts):
// todo painel agregado mostra de qual versão de pipeline vêm as análises usadas.
// v1 = análise de chamada única (pipelineVersion null); v3 = pipeline multi-etapas.

import type { PipelineBreakdown } from "@/lib/aggregates";

export default function PipelineVersionBadge({ breakdown }: { breakdown: PipelineBreakdown }) {
  if (breakdown.total === 0) return null;
  const parts: string[] = [];
  if (breakdown.v3 > 0) parts.push(`v3 multi-etapas: ${breakdown.v3}`);
  if (breakdown.v1 > 0) parts.push(`v1 chamada única: ${breakdown.v1}`);
  if (breakdown.other > 0) parts.push(`outras versões: ${breakdown.other}`);
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] ${
        breakdown.mixed
          ? "border-amber-300 bg-amber-50 text-amber-900"
          : "border-hairline bg-surface text-muted"
      }`}
      title="Versão do pipeline de codificação de cada análise usada neste painel. Corpus misto: as versões usam prompts/réguas diferentes — compare com cautela."
    >
      <span className="font-medium">pipeline:</span> {parts.join(" · ")}
      {breakdown.mixed && <strong> — corpus misto</strong>}
    </span>
  );
}
