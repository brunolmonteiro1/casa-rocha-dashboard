# SESSION HANDOFF — Commits 9/10 (dashboards agregados v3 + Master adaptado)

Branch de trabalho: `claude/casa-rocha-v3-stabilization-87iigm` (continuação de
`fix/v3-pilot-stabilization`, cujo HEAD foi incorporado por fast-forward). Tudo
pushed, **NÃO mergeado na main**. Repo standalone
`brunolmonteiro1/casa-rocha-dashboard`; a VPS do usuário faz deploy via git +
docker compose e testa ESTA branch.

## Objetivo atual do sistema
Codificar teológica/pastoralmente as 263 pregações da Casa da Rocha com IA,
produzindo análise auditável (score → evidência literal localizada → fonte) e
revisável por humano. Rota: ESTABILIZAR → VALIDAR COMPLETUDE → **DASHBOARDS v3
(feito)** → BENCHMARK DE MODELOS → PILOTO DE 5 → corpus. Estabilização (Rodada
I) e dashboards agregados (Commits 9/10, esta sessão) estão PRONTOS; benchmark e
piloto ainda não rodaram.

## O que esta sessão entregou (Commits 9/10)
Fechou a pendência da Rodada H: os dashboards e o diagnóstico master agora
consomem o pipeline v3 corretamente e sinalizam corpus misto. Detalhe cronológico
em `CHANGELOG.md` (seção "Commits 9/10").

1. `d011992` — camada compartilhada família-consciente: `average()` com
   `mean_present`/`mean_nonnull`/risco (presença separada em
   `presentCount`/`codedCount`); `getCodedScores` traz `pipelineVersion`+
   `scoreMetadataJson`; `pipelineBreakdown()`; `deriveCorpusAxisPanels()`;
   tensões família-conscientes (bump `tensions-v2-family-aware`); relatório
   executivo com presença explícita e oportunidade = presença baixa recorrente;
   `PipelineVersionBadge`; `aggregates.test.ts` (9 testes).
2. `075e631` — dashboards: nova `/dashboard/homiletica` (Eixo 1 + Etapa B, antes
   órfã); painel derivado por eixo em Equilíbrio; presença separada da média em
   Pastoral/Ortodoxia; Evidências com `evidenceBasis`/link ao run; badge v1×v3
   nas páginas agregadas.
3. `f3b1081` — Master v2: cards com família + presença; painéis derivados por
   eixo; `blindSpots` determinísticos do `gap_analysis` sob G3
   (`gap-hypotheses.ts`); snippets só de evidência validada; filtros year/series
   nos contadores; cobertura G1 + corpus misto; bumps
   `master-calc-v2-derived-panels`/`master-prompt-v2-derived-coverage` (regras
   17–20); schema barra blindSpots inventados; `gap-hypotheses.test.ts` (5) +
   master atualizado.

## Testes e último resultado
`npx vitest run`: **132 passando** (15 suítes). `npm run build` limpo;
`tsc --noEmit` limpo. Smokes com mock OpenRouter não são versionados — recriar
em scratchpad se necessário.

## Decisões metodológicas que NÃO podem ser revertidas (mantidas e reforçadas)
1. Nenhum score alterado automaticamente; falha/incoerência só rejeita ou manda
   p/ revisão. Sugestão de mudança pela auditoria ⇒ needsHumanReview sempre.
2. Evidência só literal e localizada; composta rejeitada; agregados sem
   evidência. **O Master só usa evidência validada** (localizada ou revisada).
3. Famílias de score: `mean_present` para presença/aplicabilidade (0=ausente
   fora da média), `mean_nonnull` para qualidade/agregado (null≠0), risco fora
   de média de eixo. Agregados de eixo pelo **painel derivado**
   (presentes × top-3 × amplitude × holístico), nunca média simples.
4. Runs imutáveis/versionados; recodificar = run novo (isCurrent alterna).
   Mudança de prompt/régua = bump em `versions.ts`/`*-config`/`MASTER_*`.
5. Chave ausente ≠ null (completude B2); cobertura decide o sucesso da estrutura
   (B1). Oportunidade/ponto cego exigem RECORRÊNCIA (G3) e são sempre hipótese.

## Bugs / bloqueios conhecidos
- **Branch não mergeada**: merge na main SÓ após validação visual do usuário na
  VPS + backup de `dados-do-banco/`. Na VPS: `git fetch && git checkout
  claude/casa-rocha-v3-stabilization-87iigm && docker compose --env-file
  .env.deploy up -d --build`; depois recalcular determinísticos:
  `docker compose exec dashboard npx tsx scripts/detect-biblical-references.ts`
  e `... scripts/run-lexical-analysis.ts`.
- **#13 parada por lacuna de evidência** (job needs_review): decisão humana
  pendente — re-enviar, recodificar com modelo mais capaz na Etapa D, ou revisar
  manualmente. Visível no painel "Paradas" de /coding.
- **Benchmark ainda não rodou** (bloqueia a escolha de modelo do piloto):
  `docker compose exec dashboard npx tsx scripts/benchmark-stages.ts --sermons
  "#03,#04,#12" --models "<ids do catálogo>"` — IDs sempre do catálogo vivo
  (/api/coding/models), nada presumido.
- Corpus atual é majoritariamente v1 (chamada única) + poucas v3 dos testes: o
  badge v1×v3 vai marcar "corpus misto" e as páginas da Etapa B (homilética)
  terão `n` baixo até o piloto v3 rodar. Comportamento esperado, não bug.

## Próxima tarefa recomendada — Benchmark de modelos → Piloto de 5
1. **Benchmark** (`scripts/benchmark-stages.ts`, já existe): rodar A–C dos
   modelos candidatos nas pregações de referência (#03/#04/#12) SEM projetar
   nada; comparar custo/qualidade por etapa. Escolher o modelo por etapa do
   piloto a partir do resultado (Etapas A/B/C podem diferir de D).
2. **Piloto de 5**: recodificar 5 pregações em v3 com a config escolhida
   (RecodePanel por pregação ou fila de /coding com modelo por etapa), revisar
   humanamente e conferir os dashboards já prontos desta sessão contra dados v3
   reais — em especial `/dashboard/homiletica` (Etapa B deixa de ter n baixo) e
   o Master (painéis derivados + blindSpots do gap_analysis populam de fato).
3. **G-fino**: com o piloto revisado, calibrar limiares de tensão/recorrência
   (`tensions-config.ts`, `gap-hypotheses.minRecurrence`) e a régua de cobertura
   se necessário, agora sobre dados v3 reais.

## Arquivos que a próxima sessão deve ler primeiro
1. Este handoff; `CHANGELOG.md` (Commits 9/10) para o detalhe cronológico.
2. `lib/aggregates.ts` (`average` família-consciente, `pipelineBreakdown`) e
   `lib/coding/derived-scores.ts` (`deriveCorpusAxisPanels`).
3. `lib/coding/score-fields.ts` (famílias, `INTERPRETATION_QUALITY_FIELDS`).
4. `lib/diagnostics/master-aggregate.ts`, `gap-hypotheses.ts`, `generate.ts`,
   `masterPrompt.ts`, `masterSchema.ts`.
5. `lib/report.ts` (G1–G3, helpers de cobertura) e `app/dashboard/homiletica`.
6. `scripts/benchmark-stages.ts` e `docs/PIPELINE.md` §0; `docs/ROADMAP.md`.
