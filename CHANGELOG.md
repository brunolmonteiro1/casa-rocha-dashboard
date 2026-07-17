# Changelog — Dashboard de Saúde Teológica · A Casa da Rocha

Registro das mudanças relevantes. Datas no formato AAAA-MM-DD.

## [Não lançado]

### Calibração da Etapa C + auditoria independente tipada (Etapa E) (2026-07-17)

Motivação: um run completo real com DeepSeek V4 Pro (avaliação externa por GPT)
aprovou o V4 Pro em estrutura/interpretação/formação (A–C) — dispensa procurar
substituto do Sonnet nessas etapas. O trabalho seguinte é calibração, não troca
de modelo. A arquitetura recomendada (A–C = V4 Pro · D = V4 Flash · E = modelo
de OUTRA família) já funciona por configuração por etapa, sem código.

- **Etapa C — densidade × método**: os agregados de eixo (spirituality/orthopraxy/…)
  passam a medir a DENSIDADE do conteúdo, nunca a presença de método/trilha — a
  fraqueza de método vive nos campos de aplicabilidade (spiritualDisciplinesScore,
  practicalMethodScore, institutionalActionScore) e não rebaixa o agregado.
  Corrige o `spiritualityScore=2`/`orthopraxyScore=1` do teste. `methodsOffered`
  passa a registrar método pastoral implícito ("presente, porém não sistematizado")
  em vez de ficar vazio. Rubrica dos agregados e glossário de ortopraxia
  reescritos (deixam de fundir prática com estrutura). Bumps: `formative-v3-density-vs-method`,
  `codebook-v1.4-density-vs-method` (o codebook alimenta os dois fluxos).
- **Etapa E — auditor independente tipado**: a saída ganha arrays TIPADOS —
  `scoreIssues` (field/currentScore/suggestedRange/reason), `classificationIssues`,
  `evidenceIssues`, `coverageIssues` — para que o parecer de um auditor de outra
  família seja acionável na revisão humana. A trava B4 (sugestão ⇒ revisão humana
  obrigatória) passa a disparar por qualquer um desses arrays. Input já era
  compacto (sem transcrição) e a independência de família já funcionava por
  config. Telas de auditoria (pregação + revisão) renderizam os novos campos;
  runs antigos (só `issues[]`) seguem legíveis. Bump: `audit-v3-typed-independent`.
- Fora de escopo: detector bíblico determinístico incompleto (tarefa separada).
- Testes: 140 (novos casos de schema tipado da auditoria). Validação de qualidade
  dos scores é na VPS (reprocessar #03/#14/#19 com a arquitetura por etapa).

### Commits 9/10 — Dashboards agregados v3 + adaptação do Master (2026-07-17)

Fecha a pendência da Rodada H (dashboards sobre o pipeline v3 e diagnóstico
master). A camada de agregação passou a ser **família-consciente** de ponta a
ponta e o corpus misto v1×v3 ficou visível. Branch de trabalho
`claude/casa-rocha-v3-stabilization-87iigm` (continuação de
`fix/v3-pilot-stabilization`).

- **Camada compartilhada (`lib/aggregates.ts`)**: `average()` respeita
  `FAMILY_SEMANTICS` — presença/aplicabilidade usam `mean_present` (0=ausente
  fica fora; presença e cobertura reportadas em `presentCount`/`codedCount`),
  qualidade/agregado usam `mean_nonnull` (null nunca vira 0), risco entra com 0
  real mas nunca compõe média de eixo. `getCodedScores` traz `pipelineVersion`
  e `scoreMetadataJson`. `pipelineBreakdown()` expõe a composição v1×v3 e a flag
  de corpus misto. Tensões: cada lado é família-consciente e ignora campos de
  risco (bump `tensions-v2-family-aware`).
- **Agregação de corpus por eixo (`derived-scores.ts`)**:
  `deriveCorpusAxisPanels()` — média, entre pregações, do painel derivado
  individual (presentes × top-3 × amplitude × holístico da IA). Nunca média
  simples dos componentes (decisão irreversível #3); riscos fora por construção.
- **Nova página `/dashboard/homiletica`**: consome os campos de QUALIDADE do
  Eixo 1 e da Etapa B do pipeline (`INTERPRETATION_QUALITY_FIELDS`, até aqui
  órfãos de agregação), com distribuição 1–5, `n` honesto (pregações v1 não
  pontuam a Etapa B) e drill-down por pregação. `familyOf()` passou a conhecer
  esses campos.
- **Dashboards existentes**: Equilíbrio ganhou o painel derivado por eixo do
  corpus; Pastoral e Ortodoxia separam **presença** de **média entre presentes**
  (funil, diaconia, ranking doutrinário, heatmap por média entre presentes);
  todas as páginas agregadas e os relatórios exibem o badge de composição
  v1×v3 (`PipelineVersionBadge`).
- **Evidências**: filtro e rótulo de `evidenceBasis`, método `ai_pipeline`
  reconhecido no badge, link ao `AnalysisRun` de origem (âncora `#historico`).
- **Relatório executivo (`lib/report.ts`)**: forças com presença explícita;
  oportunidade = **presença baixa recorrente** (não média baixa); doutrinas e
  funil com presença separada da média; breakdown de pipeline no cabeçalho;
  helpers G1 (`coverageLevel`, `COVERAGE_LABELS`) exportados e reusados.
- **Master (`lib/diagnostics`)**: cards com família + presença; painéis
  derivados por eixo no payload; `blindSpots` **determinísticos** a partir do
  `gap_analysis` da Etapa C agregado sob G3 (`gap-hypotheses.ts` — recorrência
  mínima; sempre hipótese, nunca acusação); snippets só de **evidência
  validada** (localizada na transcrição ou revisada) com `evidenceBasis`/run;
  contadores `needsHumanReview`/reparos passam a respeitar os filtros
  `year`/`series`; rótulo de cobertura G1 e nota de corpus misto. Bumps
  `master-calc-v2-derived-panels` e `master-prompt-v2-derived-coverage` (regras
  17–20); o schema rejeita `blindSpots` inventados sem `gapHypotheses`.
- **Testes**: `aggregates.test.ts` e `gap-hypotheses.test.ts` novos; `master`
  atualizado ao payload v2. Total **132 testes vitest**; `tsc --noEmit` e
  `npm run build` limpos.

### Rodada I — Estabilização do pipeline v3 + benchmark econômico (2026-07-16)

Motivação: os testes reais (Sonnet ~US$0,94/pregação com qualidade; DeepSeek V3
~US$0,13 mas raso, com scores ausentes marcados SUCCESS e evidências invisíveis
na revisão) mudaram o objetivo para ESTABILIZAR → VALIDAR COMPLETUDE →
BENCHMARK → PILOTO. Branch `fix/v3-pilot-stabilization`, 6 commits.

- **Integridade da revisão**: evidências do run v3 atual aparecem (o filtro
  ignorava `ai_pipeline`); parecer da Etapa E exibido sem contradição
  ("aprovada com ressalvas — revisão obrigatória permanece"); painel de
  integridade run→projeção→tela; Aprovar bloqueado (cliente e servidor) com
  run incompleto/dados divergentes; null renderiza "n/a" e nunca vira 0;
  auditoria v1 recusa pregações v3; histórico agrupado por AnalysisRun com
  tokens/custo por chamada; contadores de /coding atualizam com a fila.
- **Fim do SUCCESS falso**: cobertura estrutural determinística sobre os
  anchors (lacuna extensa/fechamento ausente ⇒ INCOMPLETE_STRUCTURE, com uma
  rodada de reparo pedindo só as macrounidades das lacunas); completude do
  catálogo de scores antes do parse tolerante (chave ausente ≠ null ⇒
  INCOMPLETE_SCORING, com reparo direcionado só dos campos pendentes);
  evidência metalinguística não prova prática; auditoria que sugere mudança
  numérica força revisão humana.
- **Modelo por etapa + custo**: config por etapa no run/job/UI (A–E podem usar
  modelos diferentes); toda chamada real acumula custo (inclusive falhas de
  parse) com requestId do OpenRouter; lote de evidência 16 (1 chamada quando
  couber); max_tokens por etapa; cache só quando o provedor suporta;
  `scripts/benchmark-stages.ts` roda A–C dos candidatos nas pregações de
  referência sem projetar nada.
- **Prompts/rubrica (bumps)**: structure-v2 (10–20 macrounidades + cobertura
  integral), formative-v2 (critérios de tipo de pregação; disperso ≠ ausente;
  lacuna só após listar práticas presentes; reconstructionAfterCritique
  exclusivamente conectada à crítica; sendingHealed 2–3 para restauração que
  desemboca em serviço; nunca omitir chaves), evidence-v3, audit-v2,
  codebook-v1.3.
- **Determinísticos**: detector bíblico entende números FALADOS ("lucas
  capítulo nove versículo vinte e três"); dicionário de crítica ganhou
  hipocrisia/moralismo/religião podre; divergência detector × IA visível como
  fontes distintas. Recalcular na VPS após atualizar:
  `docker compose exec dashboard npx tsx scripts/detect-biblical-references.ts`
  e `docker compose exec dashboard npx tsx scripts/run-lexical-analysis.ts`.
- **Relatórios honestos**: cobertura piloto/preliminar/parcial/final (nunca
  "final" com corpus incompleto); confiabilidade só com ≥10 revisadas (com a
  ressalva de que aprovar sem alterar ≠ codificação independente); risco baixo
  e tema não pertinente não viram "oportunidade".
- **Recodificação seletiva**: botão codificar/recodificar por pregação no
  acervo; painel "Recodificar com outro modelo" (com modelo por etapa) na
  página da pregação; revisada exige confirmação explícita (revisão anterior
  preservada; volta à fila de revisão); fila mostra "Paradas aguardando
  decisão" com o motivo e re-enviar.
- Migração nova: `coding_job_stage_model_config`. Suíte: 116 testes.

### Rodada H — fila durável de codificação (worker interno, 2026-07-13)

Motivação: rodar as 263 pregações no pipeline v3 (~22h) exigia manter o
navegador aberto conduzindo a fila. Uma etapa longa (estrutura na transcrição
inteira) pode levar minutos e estourava timeouts quando o navegador segurava a
requisição.

- `CodingJob` (nova tabela): fila durável com status queued/running/done/
  needs_review/failed, lock (`lockedAt`), retry com backoff (`nextAttemptAt`,
  `attempts`) e `analysisRunId` para retomar em vez de recriar.
- `lib/coding/worker.ts`: worker interno singleton (concorrência 1, SQLite) —
  `claimNext` (claim atômico via transação), `processJob` (dirige o pipeline v3
  reutilizando `startRun`/`advanceRun`; classifica falha transitória × meto‑
  dológica), `runWorkerLoop`, `resumeOrphans`. **Não duplica lógica analítica**:
  prompts, validação, evidências e persistência seguem em `pipeline.ts`.
- `instrumentation.ts`: no boot do servidor, retoma jobs órfãos e reinicia o
  worker — sobrevive a restart do processo.
- `/api/coding/queue`: enfileirar (POST) e snapshot ao vivo (GET).
- `/coding`: ação primária **"Enviar N para a fila"** (pode fechar o navegador;
  processa no servidor) + painel de fila ao vivo (na fila / processando N/5 /
  concluídas / p/ revisão / falharam + custo). "testar agora (aba aberta)"
  mantido para validação pontual.

### Rodada H — refatoração metodológica multi-etapas (2026-07-12)

**Commit 1 — correções de evidência e validação (Fase 1 do blueprint de refatoração)**
- `analyze.ts` processa **todas** as evidências antes de decidir (uma evidência inválida
  não apaga as válidas): classificação `located` / `unlocated` / `ignored_aggregate` /
  `composite_rejected` gravada em `evidenceValidationJson`.
- `validateBusinessRules` agora roda **após** a localização: só evidência realmente
  localizada na transcrição satisfaz a regra do limiar — citação fabricada não conta.
  Agregados deixam de se auto-sustentar: exigem componente específico do mesmo eixo
  com evidência **localizada**.
- `detectCompositeQuote`: citações costuradas com `[...]`/`[…]`/"[trecho omitido]" são
  rejeitadas com razão explícita; reticências naturais de fala não invalidam.
- `applyConditionalApplicability` (§6.1): incoerência semântica (ex.: crítica contextual
  ≤2 com reconstrução ≥4) vira **gatilho de revisão humana**, não falha técnica —
  fluxo errors/warnings/reviewTriggers; nenhum score é alterado.
- Normalização de enums explícita e registrada (`normalizeEnums`): aliases conhecidos,
  valor original preservado, fallback auditável — fim do `.catch()` silencioso. Novos
  alvos canônicos de crítica: `hipocrisia_religiosa`, `triunfalismo`,
  `performatividade_religiosa`, `sectarismo`, `espiritualizacao_abusiva`.
- Reparo (`repair.ts`): usa os limiares corretos (`RISK_EVIDENCE_THRESHOLDS`, incl.
  limiar 3), roda checagem de coerência ANTES de buscar evidência (campo incoerente →
  sugestão pendente para decisão humana, sem caça de citação) e nunca reaproveita nem
  salva evidência de agregado.
- Prompt (`codebook-v1.1`): regras de citação obrigatórias — trecho contínuo, nunca
  `[...]`, nunca combinar passagens, sem correção de gramática, 12–80 palavras,
  múltiplas evidências por campo permitidas.
- Testes: 49 vitest (20 novos), incluindo os dois casos reais observados com
  Sonnet 4.5 (evidência fabricada de agregado; reconstrução 4 com crítica baixa).

**Commits 2–8 — pipeline `coding-v3-multistage`**
- `AnalysisRun` (entidade-raiz de cada execução; histórico preservado, `isCurrent`)
  + tabelas por etapa (`SermonStructureAnalysis`, `SermonInterpretationAnalysis`,
  `SermonFormativeAnalysis`, `EvidenceCandidate`) com `analysisRunId @unique`;
  `derivePipelineStatus` como fonte única de status; versionamento por etapa.
- Etapa A — reconstrução estrutural fluida (sem imposição de 3 pontos; digressão
  integrada ≠ falha; sem inferência de preparação mental); anchors localizados
  deterministicamente (exact/normalized/ambiguous/not_found).
- Etapa B — hermenêutica, argumentação e homilética; scores de qualidade 1–5\|null
  (0 → null com registro).
- Etapa C — formação (crer/ser/amar/fazer/como/com quem/enviado), famílias de score
  (presence/quality/applicability/risk/aggregate), lacuna formativa revisada
  (não-desenvolvido ≠ falha), agregados derivados (`derived-scores.ts`).
- Etapa D — extração direcionada em lotes (agregados nunca entram); todas as
  candidatas em `EvidenceCandidate`, só as validadas em `SermonEvidence`;
  `scoreMetadata` por campo (§12); troca de `isCurrent`.
- Etapa E — auditoria semântica (entrada sem transcrição integral); só relata,
  nunca altera scores; finaliza o run.
- UI: `/api/coding/pipeline`; abas na página da pregação (Estrutura · Fios ·
  Argumentação · Hermenêutica · Homilética · Teologia · Formação · Evidências ·
  Auditoria · Histórico) com destaque de trechos na transcrição; fallback v1.
- Custo estimado ≈ US$0,40–0,50/pregação (Sonnet 4.5). 95 testes vitest.

### Leva 2 do Blueprint Mestre v2 — operação e diagnóstico (2026-07-12)

**Rodada E — UX do seletor de modelos OpenRouter (§21)**
- `ModelSelector`: combobox pesquisável agrupado por provedor, com nome amigável, id,
  preço estimado, janela de contexto, tags e destaque de recomendados; modo avançado
  para digitar qualquer id.
- `lib/coding/model-presets.ts`: lista de fallback curada (provedores + tags).
- `listCatalog()` com cache e fallback automático quando a API do OpenRouter falha;
  `/api/coding/models` devolve `source` (openrouter|fallback).
- Preferência de modelo por função (codificação/reparo/auditoria/relatório/master),
  persistida em `AppSetting` (`lib/coding/model-preference.ts`).

**Rodada F — Modo Diagnóstico Interno (Master Diagnostic View, §29–35)**
- Autenticação por `MASTER_PASSWORD` (separada da `APP_PASSWORD`): cookie assinado
  (HMAC), gate em middleware + página + APIs. Recurso não configurado → 404 discreto.
- `SecurityAuditLog`: trilha de acessos permitidos/negados (sem transcrições nem senhas).
- Detector determinístico de tensões com thresholds versionados (`tensions-v1`).
- Agregador com cards, denominadores, gaps, snippets rastreáveis e hash do input.
- Gerador de relatório determinístico (custo zero) ou por IA sob demanda, com validação
  (Zod + regras); `MasterDiagnosticReport` versionado + fluxo de revisão. Nível de dureza
  altera só a linguagem.

**Rodada G — auditoria por IA, testes e correção metodológica**
- **Correção de evidência para agregados de eixo**: os 5 campos agregados
  (`biblicalHealthScore`, `orthodoxyScore`, `orthopraxyScore`, `spiritualityScore`,
  `pastoralHealthScore`) deixam de exigir citação própria; ficam fundamentados quando
  alguma categoria específica do mesmo eixo tem evidência. Corrige rejeições falsas de
  pregações inteiras (caso observado em teste: #03). Prompt, validação e reparo alinhados.
- Auditoria por IA sob demanda (§17): botão "Auditar com IA" na revisão; 2ª passagem que
  só aponta problemas e **nunca altera scores**; registrada como tentativa `AUDIT` imutável.
- Testes automatizados (vitest, §40): schema/regras de evidência (incl. agregados),
  localização de evidência, detector de tensões, validação do relatório master e token master.

### Leva 1 do Blueprint Mestre v2 — núcleo metodológico (2026-07-12)

- **Rodada A** — tentativas de IA imutáveis e auditáveis (`CodingAttempt`, "Ver resposta da IA").
- **Rodada B** — reparo seguro por evidência + sugestões de score pendentes de aprovação
  humana; a IA nunca altera score automaticamente.
- **Rodada C** — campos contextuais novos (crítica contextual, diaconia orgânica ×
  institucional, `applicationMode`/`discourseMode`, idolatria política) + evidência obrigatória
  por limiar de risco.
- **Rodada D** — proveniência e didática; ISC renomeado para "Sinalizador lexical de crítica
  religiosa" (env `CRITIQUE_LEXICAL_SIGNAL_THRESHOLD`); Home didática; `MethodologyTooltip`.

## Fases 1–6 + Rodada 7 (2026-07-10 a 2026-07-11)

- Importador e banco (266 fontes / 263 pregações), tabela e busca, codebook e codificação
  por IA via OpenRouter, dashboards básico e avançado, relatórios, e base teológica executável
  (rubrica + glossário + padrão confessional lido em runtime). Ver `docs/ROADMAP.md`.
