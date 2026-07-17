// Bloco D (plano v4) — Harness de benchmark econômico por etapa.
//
// Roda APENAS as etapas A–C (estrutura → interpretação → formação) de cada
// modelo candidato nas pregações de referência, e extrai métricas objetivas:
// cobertura estrutural (B1), completude de scores (B2), tokens, custo, duração
// e falhas. As etapas D–E NÃO rodam — o run fica intencionalmente inacabado,
// SEM projeção (isCurrent continua false): o banco e a revisão não são tocados.
// Os runs Sonnet existentes são o padrão-ouro; não gere novos runs Sonnet.
//
// Uso (na VPS: docker compose exec dashboard npx tsx scripts/benchmark-stages.ts …):
//   npx tsx scripts/benchmark-stages.ts \
//     --sermons "#03,#04,#12" \
//     --models "deepseek/deepseek-chat,qwen/qwen-plus" \
//     [--out docs/benchmarks/2026-07-16.md]
//
// IDs de modelo: confira o catálogo vivo em /api/coding/models (ou
// https://openrouter.ai/models) — nada de preço/ID presumido.
import fs from "node:fs";
import path from "node:path";
import { prisma } from "../lib/db";
import {
  runFormativeStage,
  runInterpretationStage,
  runStructureStage,
  startRun,
} from "../lib/coding/pipeline";

interface StageMetric {
  ok: boolean;
  error?: string;
  durationMs: number;
}

interface CellResult {
  sermon: string;
  model: string;
  runId: string;
  stages: Record<"structure" | "interpretation" | "formative", StageMetric | null>;
  coverageRatio: number | null;
  coverageWarnings: string[];
  units: number | null;
  scoreCompleteness: { numeric: number; nullCount: number; missing: number; invalidType: number } | null;
  totalTokens: number | null;
  totalCostUsd: number | null;
}

function parseArgs(): { sermons: string[]; models: string[]; out: string | null } {
  const get = (flag: string): string | null => {
    const i = process.argv.indexOf(flag);
    return i !== -1 && process.argv[i + 1] ? process.argv[i + 1] : null;
  };
  const sermons = (get("--sermons") ?? "#03,#04,#12").split(",").map((s) => s.trim()).filter(Boolean);
  const models = (get("--models") ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  return { sermons, models, out: get("--out") };
}

// Resolve a pregação SEM ambiguidade: `--sermons "#03"` não pode casar com
// `#036`/`#030` e disparar uma chamada paga na pregação errada. Preferimos o
// título ancorado (`#03 ` ou `#03 -`); se sobra mais de um candidato real,
// abortamos listando-os em vez de escolher às cegas.
async function findSermon(needle: string): Promise<{ id: string; title: string } | { ambiguous: { id: string; title: string }[] } | null> {
  const matches = await prisma.sermon.findMany({
    where: { isSermon: true, title: { contains: needle } },
    select: { id: true, title: true },
    orderBy: { messageNumber: "asc" },
  });
  if (matches.length === 0) return null;
  if (matches.length === 1) return matches[0];
  const anchored = matches.filter((m) => m.title.startsWith(`${needle} `) || m.title.startsWith(`${needle}-`));
  if (anchored.length === 1) return anchored[0];
  return { ambiguous: anchored.length > 1 ? anchored : matches };
}

async function extractRunMetrics(runId: string): Promise<Pick<CellResult, "coverageRatio" | "coverageWarnings" | "units" | "scoreCompleteness" | "totalTokens" | "totalCostUsd">> {
  const run = await prisma.analysisRun.findUnique({
    where: { id: runId },
    select: { totalTokens: true, totalCostUsd: true, structure: { select: { structureJson: true } } },
  });
  let units: number | null = null;
  try {
    const st = JSON.parse(run?.structure?.structureJson ?? "null") as { discourseUnits?: unknown[] } | null;
    units = st?.discourseUnits?.length ?? null;
  } catch { /* estrutura ilegível */ }

  // Cobertura e completude vêm do validationIssuesJson dos attempts (B1/B2).
  const attempts = await prisma.codingAttempt.findMany({
    where: { analysisRunId: runId, attemptType: { in: ["STRUCTURE", "FORMATIVE_SCORING"] } },
    orderBy: { createdAt: "desc" },
    select: { attemptType: true, validationIssuesJson: true },
  });
  let coverageRatio: number | null = null;
  let coverageWarnings: string[] = [];
  let scoreCompleteness: CellResult["scoreCompleteness"] = null;
  for (const a of attempts) {
    try {
      const v = JSON.parse(a.validationIssuesJson ?? "{}") as {
        coverage?: { coverageRatio?: number; warnings?: { code: string }[] };
        completeness?: { numeric: number; nullCount: number; missing: number; invalidType: number };
        scoreCompleteness?: { numeric: number; nullCount: number; missing: number; invalidType: number };
      };
      if (coverageRatio == null && v.coverage?.coverageRatio != null) {
        coverageRatio = v.coverage.coverageRatio;
        coverageWarnings = (v.coverage.warnings ?? []).map((w) => w.code);
      }
      const comp = v.scoreCompleteness ?? v.completeness;
      if (!scoreCompleteness && comp) scoreCompleteness = comp;
    } catch { /* attempt sem json */ }
  }
  return {
    coverageRatio,
    coverageWarnings,
    units,
    scoreCompleteness,
    totalTokens: run?.totalTokens ?? null,
    totalCostUsd: run?.totalCostUsd ?? null,
  };
}

async function runCell(sermon: { id: string; title: string }, model: string): Promise<CellResult> {
  const cell: CellResult = {
    sermon: sermon.title,
    model,
    runId: "",
    stages: { structure: null, interpretation: null, formative: null },
    coverageRatio: null,
    coverageWarnings: [],
    units: null,
    scoreCompleteness: null,
    totalTokens: null,
    totalCostUsd: null,
  };
  const started = await startRun(sermon.id, { default: model }, "benchmark");
  if (!started.ok) {
    cell.stages.structure = { ok: false, error: started.error, durationMs: 0 };
    return cell;
  }
  cell.runId = started.runId;

  const runners = [
    ["structure", runStructureStage],
    ["interpretation", runInterpretationStage],
    ["formative", runFormativeStage],
  ] as const;
  for (const [stage, runner] of runners) {
    const t0 = Date.now();
    try {
      const res = await runner(started.runId);
      cell.stages[stage] = { ok: res.ok, error: res.error, durationMs: Date.now() - t0 };
      if (!res.ok) break; // etapa seguinte depende desta
    } catch (e) {
      cell.stages[stage] = { ok: false, error: e instanceof Error ? e.message : String(e), durationMs: Date.now() - t0 };
      break;
    }
  }

  Object.assign(cell, await extractRunMetrics(started.runId));

  // O run de benchmark existe só para as métricas A–C (já extraídas) e nunca é
  // projetado (isCurrent permanece false). Marcamos terminal para não ficar como
  // "running/scored_by_ai" poluindo o histórico da pregação como trabalho pendente.
  await prisma.analysisRun
    .update({
      where: { id: started.runId },
      data: { status: "superseded", completedAt: new Date(), failReason: "benchmark A–C (etapas D–E não executadas por desenho; run não projetado)" },
    })
    .catch(() => { /* métricas já capturadas; marcação é só cosmética */ });
  return cell;
}

function fmtCell(c: CellResult): string {
  const stg = (["structure", "interpretation", "formative"] as const)
    .map((s) => {
      const m = c.stages[s];
      if (!m) return "·";
      return m.ok ? "✅" : `❌(${(m.error ?? "").slice(0, 60)})`;
    })
    .join(" ");
  const cov = c.coverageRatio != null ? `${Math.round(c.coverageRatio * 100)}%` : "—";
  const comp = c.scoreCompleteness
    ? `${c.scoreCompleteness.numeric}num/${c.scoreCompleteness.nullCount}null/${c.scoreCompleteness.missing}miss`
    : "—";
  const cost = c.totalCostUsd != null ? `US$${c.totalCostUsd.toFixed(3)}` : "—";
  return `| ${c.sermon.slice(0, 34)} | ${c.model} | ${stg} | ${cov} ${c.coverageWarnings.join(",") || ""} | ${c.units ?? "—"} | ${comp} | ${c.totalTokens?.toLocaleString("pt-BR") ?? "—"} | ${cost} |`;
}

async function main() {
  const { sermons, models, out } = parseArgs();
  if (models.length === 0) {
    console.error("Informe --models \"id1,id2\" (confira IDs no catálogo /api/coding/models).");
    process.exit(1);
  }
  if (!process.env.OPENROUTER_API_KEY) {
    console.error("OPENROUTER_API_KEY ausente no ambiente.");
    process.exit(1);
  }

  const resolved: { id: string; title: string }[] = [];
  for (const s of sermons) {
    const found = await findSermon(s);
    if (!found) {
      console.error(`Pregação não encontrada: "${s}"`);
      process.exit(1);
    }
    if ("ambiguous" in found) {
      console.error(`Referência ambígua "${s}" — casou com ${found.ambiguous.length} pregações:`);
      for (const m of found.ambiguous) console.error(`  · ${m.title}`);
      console.error("Refine o filtro (ex.: mais dígitos ou parte do título) para não gastar chamada na errada.");
      process.exit(1);
    }
    resolved.push(found);
  }

  console.log(`Benchmark A–C · ${resolved.length} pregações × ${models.length} modelos (runs NÃO projetam nada)\n`);
  const results: CellResult[] = [];
  for (const model of models) {
    for (const sermon of resolved) {
      console.log(`→ ${model} × ${sermon.title.slice(0, 50)}…`);
      const cell = await runCell(sermon, model);
      results.push(cell);
      console.log(`   ${fmtCell(cell)}`);
    }
  }

  const header = [
    `# Benchmark de modelos por etapa — ${new Date().toISOString().slice(0, 16)}`,
    "",
    "Etapas A–C somente; runs de benchmark nunca viram isCurrent (nada projetado).",
    "Compare com os runs Sonnet existentes (padrão-ouro) nas mesmas pregações.",
    "",
    "| Pregação | Modelo | A B C | Cobertura (warnings) | Unidades | Scores (num/null/miss) | Tokens | Custo |",
    "|---|---|---|---|---|---|---|---|",
  ];
  const table = [...header, ...results.map(fmtCell)].join("\n");
  console.log("\n" + table);
  if (out) {
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, table + "\n");
    console.log(`\nSalvo em ${out}`);
  }
  await prisma.$disconnect();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
