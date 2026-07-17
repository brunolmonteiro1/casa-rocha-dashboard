# SESSION HANDOFF — Rodada I (estabilização v3 + benchmark econômico)

Branch: `fix/v3-pilot-stabilization` · HEAD `659ef04` (6 commits, tudo pushed,
**NÃO mergeada na main**). Repo standalone `brunolmonteiro1/casa-rocha-dashboard`
(extraído do monorepo App); VPS do usuário faz deploy via git + docker compose e
está testando ESTA branch.

## Objetivo atual do sistema
Codificar teológica/pastoralmente as 263 pregações da Casa da Rocha com IA,
produzindo análise auditável (score → evidência literal localizada → fonte) e
revisável por humano. Após os testes reais (Sonnet caro e bom; DeepSeek barato e
raso), a rota é: ESTABILIZAR → VALIDAR COMPLETUDE → BENCHMARK DE MODELOS →
PILOTO DE 5 → corpus. A estabilização (esta sessão) está PRONTA; benchmark e
piloto ainda não rodaram.

## O que está funcionando
- Tudo da Rodada H (pipeline v3 5 etapas, fila durável com worker interno).
- Testes reais na VPS: #03 Sonnet 4.5 (US$0,94, qualidade validada por crítica
  externa); lote de 5 DeepSeek V3 (~US$0,13/pregação, raso); DeepSeek V4 Pro
  (falha de JSON na #17, falha de provedor na #18, lacuna de evidência
  recorrente na #13 — pneumatologia 5 sem citação localizável).
- Rodada I (esta sessão): revisão íntegra, SUCCESS falso eliminado, modelo por
  etapa, custo por chamada real, prompts recalibrados, detector falado,
  relatórios honestos, recodificação seletiva. 116 testes vitest; build limpo.

## O que foi implementado nesta sessão (6 commits)
1. `9de0073` — Revisão: evidências do run v3 atual (filtro incluía só
   ai_coding); Etapa E exibida sem contradição ("aprovada com ressalvas");
   painel de integridade run→projeção→tela; Aprovar bloqueado (cliente+servidor)
   com run incompleto/divergência/anulação em massa; null="n/a"; auditoria v1
   recusa runs v3; histórico agrupado por AnalysisRun com custo por chamada;
   contadores de /coding vivos; H1 custo em TODA chamada (inclusive parse
   falho) + requestId + usage.include.
2. `bf057a8` — B1 cobertura estrutural determinística (structure-coverage.ts;
   lacuna extensa/fechamento ausente ⇒ INCOMPLETE_STRUCTURE + reparo só das
   lacunas); B2 completude do catálogo antes do parse (chave ausente ≠ null ⇒
   INCOMPLETE_SCORING + reparo só dos campos pendentes); B3 evidência
   metalinguística não prova prática; B4 sugestão de mudança de score força
   revisão humana. Bumps: evidence-v3, audit-v2.
3. `d5f7730` — Modelo por etapa (StageModelConfig no run; CodingJob.modelConfigJson
   + migração; UI avançada em /coding); max_tokens por etapa; lote de evidência
   16; cache só Anthropic; scripts/benchmark-stages.ts (roda A–C dos candidatos
   nas #03/#04/#12 SEM projetar nada); painel "Paradas aguardando decisão" na
   fila (jobs needs_review/failed eram invisíveis) + force enqueue.
4. `6522b7e` — Prompts: structure-v2 (10–20 macrounidades + cobertura integral),
   formative-v2 (critérios de tipo de pregação; disperso≠ausente; lacuna só após
   listar práticas; reconstructionAfterCritique SÓ conectada à crítica;
   sendingHealed 2–3 p/ restauração→serviço; nunca omitir chaves), codebook-v1.3;
   rubricas reescritas; detector bíblico em lib/biblical-references.ts com
   números FALADOS ("lucas capítulo nove versículo vinte e três"); dicionário de
   crítica +hipocrisia/moralismo/religião podre; divergência detector×IA visível;
   aba Formação distingue modo formativo × modo de aplicação (ser×fazer).
5. `659ef04` — Relatórios: cobertura piloto/preliminar/parcial/final (nunca
   "final" com corpus incompleto); confiabilidade só com ≥10 revisadas (aprovar
   sem alterar ≠ codificação independente); risco/campos condicionais fora das
   "oportunidades"; recodificação seletiva (botão no acervo; RecodePanel na
   pregação com modelo por etapa; revisada exige confirmação + force, revisão
   anterior preservada); CHANGELOG Rodada I completo.
6. (Fases 1–2 incluem 21 testes novos: cobertura, completude, detector.)

## Arquivos principais alterados/criados
- `lib/coding/`: pipeline.ts (B1/B2/B4, modelForStage, budgets), worker.ts
  (config por etapa, force, attention), openrouter.ts (usage.include, cache,
  maxTokens, requestId), structure-coverage.ts (novo), structurePrompt.ts,
  formativePrompt.ts, evidencePrompt.ts, auditStagePrompt (via versions),
  rubric.ts, schema.ts (assessScoreCompleteness), audit.ts (guarda v3),
  versions.ts, analyze.ts (versão).
- `lib/`: biblical-references.ts (novo), dictionaries.ts, report.ts (G1–G3).
- `app/`: coding/review/[id]/page.tsx, coding/page.tsx, api/coding/{queue,review},
  sermons/page.tsx (coluna codificar), sermons/[id]/page.tsx (histórico por run,
  divergência de fontes, RecodePanel).
- `components/`: coding/{ReviewForm,CodeAction}.tsx, sermon/{SermonPipelineTabs,
  RecodePanel}.tsx.
- `scripts/`: benchmark-stages.ts (novo), detect-biblical-references.ts (fino).
- `prisma/`: migração `20260716014902_coding_job_stage_model_config`.

## Testes e último resultado
`npx vitest run`: **116 passando** (10 suítes antigas + structure-coverage,
score-completeness, biblical-references). `npm run build` limpo; `tsc --noEmit`
limpo. Smokes da Rodada H (mock OpenRouter) NÃO são versionados — recriar em
scratchpad se necessário.

## Bugs / bloqueios conhecidos
- **Branch não mergeada**: merge na main SÓ após validação visual do usuário na
  VPS + backup de `dados-do-banco/`. VPS: `git fetch && git checkout
  fix/v3-pilot-stabilization && docker compose --env-file .env.deploy up -d
  --build`; depois recalcular determinísticos:
  `docker compose exec dashboard npx tsx scripts/detect-biblical-references.ts`
  e `... scripts/run-lexical-analysis.ts`.
- **#13 parada por lacuna de evidência** (job needs_review): decisão humana
  pendente — re-enviar, recodificar com modelo mais capaz na Etapa D, ou revisar
  manualmente. Agora visível no painel "Paradas" de /coding.
- **Benchmark ainda não rodou** (bloqueia a escolha de modelo do piloto):
  `docker compose exec dashboard npx tsx scripts/benchmark-stages.ts --sermons
  "#03,#04,#12" --models "<ids do catálogo>"` — IDs sempre do catálogo vivo
  (/api/coding/models), nada presumido.
- Runs v1×v3 misturados no corpus sem sinalização agregada (ver próxima tarefa).

## Decisões metodológicas que NÃO podem ser revertidas
1. Nenhum score alterado automaticamente; falha/incoerência só rejeita ou manda
   p/ revisão. Sugestão de mudança pela auditoria ⇒ needsHumanReview sempre.
2. Evidência só literal e localizada; composta rejeitada; agregados sem evidência.
3. Famílias de score: quality usa null (≠0); risco fora das médias; agregados
   nunca por média simples (painel derivado: presentes × top-3 × amplitude ×
   holístico).
4. Runs imutáveis/versionados; recodificar = run novo (isCurrent alterna);
   revisada só recodifica com confirmação explícita e a revisão anterior
   permanece no histórico. Mudança de prompt = bump em versions.ts.
5. **Chave ausente ≠ null** (completude B2); **cobertura decide o sucesso da
   estrutura**, não a contagem de unidades (B1).

## Próxima tarefa recomendada — "Commits 9/10": dashboards agregados v3 + Master
Mapa técnico já levantado (não redescobrir):
- `lib/aggregates.ts`: `getCodedScores` não traz `pipelineVersion` nem
  `scoreMetadataJson`; `average()` é média simples INCLUINDO zeros e aceita
  campos de risco — diverge da decisão irreversível #3. Corrigir na camada
  compartilhada primeiro.
- `deriveAllAxisPanels` (`lib/coding/derived-scores.ts`) só é consumido em
  `app/sermons/[id]/page.tsx` — criar agregação de corpus por eixo com ele
  (média dos presentMean/top3/holístico entre pregações; risco fora).
- `INTERPRETATION_QUALITY_FIELDS` (score-fields.ts:157) estão FORA de
  SCORE_FIELDS → órfãos de toda agregação. Candidatos ao novo
  `/dashboard/homiletica` (ROADMAP.md:110); campos são null em v1 (n = só v3).
- Corpus misto v1×v3: nenhuma página/relatório/Master filtra ou sinaliza
  `pipelineVersion` (promessa de versions.ts:1-3 não implementada) — expor
  breakdown e badge.
- Master (`lib/diagnostics/master-aggregate.ts` buildMasterPayload): herda
  average simples (cards/gaps/tensões via `tensions.ts:sideAverage`); ignora
  scoreMetadataJson/evidenceStatus, gapAnalysisJson (blindSpots fica [] em
  `generate.ts:55`), tabelas por-run e pipelineVersion; needsHumanReview não
  respeita filtros year/series. Adaptar: painéis derivados nos cards; snippets
  só de evidência validada; gap_analysis agregado sob regras G3 (recorrência,
  hipótese) → blindSpots; filtros corretos; nota de cobertura (reusar labels G1
  de `lib/report.ts`); bump do masterPrompt.
- Ordem: (a) camada compartilhada; (b) dashboards (equilíbrio/séries/pastoral/
  relatórios + /dashboard/homiletica + evidence com evidenceBasis/link ao run);
  (c) Master. Depois: benchmark → piloto de 5 → G-fino com dados do piloto.

## Arquivos que a próxima sessão deve ler primeiro
1. Este handoff; `CHANGELOG.md` (Rodada I) para o detalhe cronológico.
2. `lib/aggregates.ts` e `lib/coding/derived-scores.ts` (o conflito central).
3. `lib/coding/score-fields.ts` (famílias, INTERPRETATION_QUALITY_FIELDS).
4. `lib/diagnostics/master-aggregate.ts`, `generate.ts`, `tensions.ts`.
5. `lib/report.ts` (G1–G3 — referência de estilo para honestidade estatística).
6. `docs/PIPELINE.md` §0 e `docs/ROADMAP.md:103-110`.
