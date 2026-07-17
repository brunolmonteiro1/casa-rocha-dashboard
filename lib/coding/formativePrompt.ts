// Etapa C — análise teológica, pastoral e formativa (§5-C do blueprint).
// Entrada: transcrição + mapa estrutural (A) + resumo interpretativo (B).
// Produz: campos categóricos contextuais, TODOS os scores 0–5 com régua POR
// FAMÍLIA, resultado formativo (C.1) e lacuna formativa revisada (§13).
// NÃO produz evidências — a extração direcionada é a Etapa D.
import { z } from "zod";
import { baselinePromptSection } from "./baseline";
import { GLOSSARY } from "./glossary";
import { scoreCatalog } from "./prompt";
import {
  CodingResponseSchema,
  foldEnumValue,
  normalizeEnums,
  type CodingResponse,
  type EnumNormalization,
} from "./schema";
import { FAMILY_SEMANTICS, SCORE_FIELDS, type ScoreFamily } from "./score-fields";
import { FORMATIVE_PROMPT_VERSION } from "./versions";

export const FORMATION_MODES = [
  "orthodoxy", "orthopathy", "orthopraxy", "method", "community", "mission", "balanced",
] as const;

export const DISCIPLE_PROFILES = [
  "worshiper", "biblically_formed", "healed_listener", "servant", "missionary",
  "critical_of_system", "community_member", "contemplative", "repentant", "not_identifiable",
] as const;

// §13 — lacuna formativa revisada: "não desenvolvido" ≠ "falha";
// expected_but_not_developed só quando a PRÓPRIA pregação cria a expectativa.
export const COMPLEMENT_STATUSES = [
  "not_applicable", "optional_complement", "expected_but_not_developed",
  "strong_identity_weak_practice", "strong_doctrine_weak_method",
] as const;

function tolerant<const T extends readonly [string, ...string[]]>(
  allowed: T,
  fallback: T[number],
  log: EnumNormalization[],
  field: string
) {
  return z.preprocess((v) => {
    if (typeof v !== "string") return v;
    if ((allowed as readonly string[]).includes(v)) return v;
    const folded = foldEnumValue(v);
    const normalized = (allowed as readonly string[]).includes(folded) ? folded : fallback;
    log.push({
      field,
      received: v,
      normalized,
      reason: normalized === folded ? "normalização de formato (caixa/acento/espaço)" : "categoria não canônica",
    });
    return normalized;
  }, z.enum(allowed));
}

function buildExtraSchema(log: EnumNormalization[]) {
  return z.object({
    formation: z
      .object({
        beliefsFormed: z.array(z.string()).catch([]),
        identityFormed: z.array(z.string()).catch([]),
        affectionsFormed: z.array(z.string()).catch([]),
        practicesCalledFor: z.array(z.string()).catch([]),
        methodsOffered: z.array(z.string()).catch([]),
        communityImplications: z.array(z.string()).catch([]),
        missionImplications: z.array(z.string()).catch([]),
        hopePresented: z.array(z.string()).catch([]),
        dominantFormationMode: tolerant(FORMATION_MODES, "balanced", log, "formation.dominantFormationMode"),
        discipleProfile: z.array(tolerant(DISCIPLE_PROFILES, "not_identifiable", log, "formation.discipleProfile")).catch([]),
      })
      .catch({
        beliefsFormed: [], identityFormed: [], affectionsFormed: [], practicesCalledFor: [],
        methodsOffered: [], communityImplications: [], missionImplications: [], hopePresented: [],
        dominantFormationMode: "balanced", discipleProfile: [],
      }),
    gap_analysis: z
      .object({
        notDevelopedInThisSermon: z.array(z.string()).catch([]),
        formativeComplement: z
          .object({
            status: tolerant(COMPLEMENT_STATUSES, "not_applicable", log, "gap_analysis.formativeComplement.status"),
            theme: z.string().nullable().catch(null),
            reason: z.string().nullable().catch(null),
          })
          .catch({ status: "not_applicable", theme: null, reason: null }),
        corpusHypotheses: z.array(z.string()).catch([]),
      })
      .catch({ notDevelopedInThisSermon: [], formativeComplement: { status: "not_applicable", theme: null, reason: null }, corpusHypotheses: [] }),
  });
}

export type FormativeExtra = z.infer<ReturnType<typeof buildExtraSchema>>;
export type FormativeResponse = CodingResponse & FormativeExtra;

export function parseFormativeResponse(raw: unknown):
  | { success: true; data: FormativeResponse; normalizations: EnumNormalization[] }
  | { success: false; issues: string[]; normalizations: EnumNormalization[] } {
  // Reusa a normalização registrada dos enums categóricos do v1 (schema.ts)
  const { value, normalizations } = normalizeEnums(raw);
  const log: EnumNormalization[] = [...normalizations];
  const base = CodingResponseSchema.safeParse(value);
  const extra = buildExtraSchema(log).safeParse(value);
  if (!base.success || !extra.success) {
    const issues = [
      ...(base.success ? [] : base.error.issues),
      ...(extra.success ? [] : extra.error.issues),
    ].map((i) => `${i.path.join(".")}: ${i.message}`);
    return { success: false, issues, normalizations: log };
  }
  return { success: true, data: { ...base.data, ...extra.data }, normalizations: log };
}

// ── B2 — Complementação de scores ausentes/inválidos ────────────────────────
// Reparo direcionado: pede APENAS os campos pendentes, preservando os válidos.
export const FORMATIVE_COMPLETION_PROMPT_SUFFIX = "+score-completion-v1";

export function buildScoreCompletionPrompt(input: {
  title: string;
  transcriptText: string;
  structureMap: string;
  pendingFields: { field: string; label: string; familyLabel: string; scale: string; rubricHint: string | null }[];
}): { system: string; user: string } {
  const catalog = input.pendingFields
    .map((f) => `- "${f.field}" (${f.label}) — família ${f.familyLabel}; escala: ${f.scale}${f.rubricHint ? `; rubrica: ${f.rubricHint}` : ""}`)
    .join("\n");
  const system = `Você é um pesquisador de teologia pastoral completando a pontuação de UMA pregação. A codificação principal já existe, mas os campos abaixo vieram AUSENTES ou com tipo inválido. Sua única tarefa: pontuar exatamente ESTES campos.

REGRAS:
- cada campo recebe um inteiro 0–5 OU null explícito (null = não aplicável/não avaliável — nunca 0);
- NUNCA omita nenhum dos campos pedidos: chave ausente invalida a resposta;
- use apenas a transcrição e o mapa estrutural; não invente;
- não repita campos que não foram pedidos.

CAMPOS PENDENTES (pontue todos):
${catalog}

FORMATO DE SAÍDA: responda APENAS com JSON válido: { "scores": { "<campo>": 0-5 | null, … } }`;

  const user = `PREGAÇÃO: ${input.title}

MAPA ESTRUTURAL (Etapa A):
${input.structureMap}

TRANSCRIÇÃO COMPLETA:
${input.transcriptText}`;

  return { system, user };
}

function familyScales(): string {
  const order: ScoreFamily[] = ["presence", "quality", "applicability", "risk", "aggregate"];
  return order
    .map((fam) => {
      const s = FAMILY_SEMANTICS[fam];
      const fields = SCORE_FIELDS.filter((f) => f.family === fam).map((f) => `"${f.field}"`);
      return `• ${s.label.toUpperCase()} — escala: ${s.scale}\n  0 significa: ${s.zeroMeaning} · null significa: ${s.nullMeaning}\n  campos: ${fields.join(", ")}`;
    })
    .join("\n\n");
}

export function buildFormativePrompt(input: {
  title: string;
  series: string | null;
  year: number | null;
  transcriptText: string;
  structureMap: string;
  interpretationSummary: string;
}): { system: string; user: string; version: string } {
  const system = `Você é um pesquisador de teologia pastoral e análise de conteúdo codificando UMA pregação da igreja A Casa da Rocha (pregador Zé Bruno) para um estudo formativo encomendado pelo presbitério. Esta é a ETAPA FORMATIVA de um pipeline: a estrutura (mapa) e a interpretação (resumo) já foram analisadas — aqui você pontua os eixos teológicos e formativos e descreve o resultado formativo. As EVIDÊNCIAS literais serão extraídas numa etapa posterior: NÃO inclua array "evidencias" nesta resposta.

REGRAS INEGOCIÁVEIS:
- não faça julgamento pessoal sobre o pregador; não infira intenção, caráter ou motivação;
- não invente dados; não use conhecimento externo à transcrição;
- não estime percentuais globais nem faça conclusão geral sobre a igreja;
- UMA pregação isolada NÃO representa a dieta inteira: ausência de um tema NESTA mensagem não é lacuna da igreja;
- campo incerto → confiança baixa.

FAMÍLIAS DE SCORE — cada campo pertence a UMA família e usa a escala DELA (não misture):
${familyScales()}

REGRAS DE APLICABILIDADE CONDICIONAL (crítica religiosa contextual):
- se "contextualCritiqueIntensityScore" = 0: use null em biblicalGroundingOfCritiqueScore, reconstructionAfterCritiqueScore e activationAfterCritiqueScore; critic_target e critic_tone = "nao_identificavel"; healthy_or_demobilizing_critique = "not_identifiable";
- se intensidade 1–2 (crítica pontual): reconstructionAfterCritiqueScore = null, SALVO se a reconstrução retomar EXPLICITAMENTE o alvo criticado (a conexão deve ser citável); não classifique fortemente como saudável/desmobilizadora;
- se intensidade ≥3: avalie alvo, tom, fundamentação, reconstrução, ativação e saúde da crítica normalmente.
- DISTINÇÃO: "discipleshipReconstructionScore" mede a construção positiva de identidade/maturidade/comunidade na pregação COMO UM TODO; "reconstructionAfterCritiqueScore" mede EXCLUSIVAMENTE a reconstrução EXPLICITAMENTE conectada à crítica religiosa identificada (nomeia/retoma o que foi criticado e aponta a alternativa). Reconstrução cristã geral NUNCA pontua aqui — pertence ao discipular. Uma pregação pode ter reconstrução discipular 4 e reconstrução pós-crítica null/2.

CRITÉRIOS DE "tipo_de_pregacao" (escolha pelo que DOMINA a organização do discurso):
- "expositiva_sequencial"/"expositiva_isolada": a exposição SEQUENCIAL do texto bíblico domina a organização — o sermão caminha versículo a versículo/bloco a bloco;
- "tematica_biblica": uma tese/tema organiza o discurso e os textos gravitam ao redor dela;
- "doutrinaria": o desenvolvimento de uma doutrina domina, com textos em função dela;
- "hibrida": combina exposição + desenvolvimento teológico extenso + aplicação pastoral emergente sem que UM modo domine — na dúvida entre expositiva e temática/doutrinária, use "hibrida" (não force "expositiva_isolada" só porque há um texto-base).

${baselinePromptSection()}

${GLOSSARY}

CAMPOS DE SCORE (use exatamente estes nomes; rubrica por categoria):
${scoreCatalog()}

CALIBRAÇÃO ANTIVIÉS (evite subpontuar o que é REAL mas disperso/não-sistemático):
- DISPERSO ≠ AUSENTE. Um tema desenvolvido em VÁRIOS pontos da pregação, mesmo sem ser central nem sistematizado, é presença 3 (desenvolvido) — NÃO 1. Reserve 1 para menção única de passagem e 0 para ausência real. Ex.: se o Espírito Santo aparece repetidamente como agente da santificação (carne × Espírito, dependência diária, força do Espírito), pneumatologia é ≥3, ainda que não haja exposição sistemática da pessoa do Espírito.
- Separe CENTRALIDADE de PRESENÇA: não ser o tema governante não rebaixa para 1. Um bloco desenvolvido no fechamento (ex.: igreja como comunidade de crucificados, cuidado mútuo, não condenar quem tropeça) é eclesiologia/mutualidade ≥3, mesmo que a mensagem não seja "sobre a igreja".
- APLICABILIDADE (practicalMethodScore, practicalActivationScore etc.): distinga "método sistemático" de "práticas concretas dispersas". Ações reconhecíveis e datáveis (ajoelhar, orar, estudar a Palavra, confessar ao cônjuge, pedir perdão aos filhos, cuidar de alguém) SEM trilha organizada = 3 (direção reconhecível) ou 4 (prática concreta), NUNCA 1. Reserve 1–2 para princípio abstrato/exortação genérica sem ação reconhecível.
- REPETIÇÃO NOMINAL ≠ DESENVOLVIMENTO: contar menções não basta para subir score; mas presença SUBSTANTIVA distribuída (o tema volta com conteúdo novo) justifica 3 mesmo sem sistematização. Não central ≠ ausente.
- AGREGADOS DE EIXO (spiritualityScore, orthopraxyScore, orthodoxyScore, pastoralHealthScore, biblicalHealthScore) medem a DENSIDADE do conteúdo do eixo na pregação — NÃO a presença de método/trilha organizada. A fraqueza de método é medida SEPARADAMENTE nos campos de aplicabilidade do eixo (spiritualDisciplinesScore, practicalMethodScore, institutionalActionScore, practicalActivationScore). NUNCA rebaixe o agregado holístico só porque falta sistematização/trilha: densidade alta + método fraco é a combinação MAIS COMUM deste púlpito, e as duas coisas convivem sem se anular. Ex.: uma pregação que desenvolve habitação do Espírito, intercessão, intimidade, sondagem do coração e transformação SEM propor uma trilha devocional organizada é spiritualityScore 3–4 (densidade real) E spiritualDisciplinesScore 1–2 (método fraco) — jamais colapse ambos em 2. Idem ortopraxia: convocações práticas reais e distribuídas (permitir a sondagem, não resistir à transformação, ser sal e luz, cuidar de quem geme) mantêm orthopraxyScore ≥2–3 mesmo com practicalMethodScore 1–2.
- Os exemplos deste prompt são ILUSTRATIVOS: nunca presuma que ocorrem na pregação analisada — verifique na transcrição.
- Considere a pregação INTEIRA, incluindo o fechamento e os movimentos aparentemente espontâneos: um bloco emergente (ex.: restauração de Pedro → cuidado das ovelhas) pode acrescentar envio, graça ao fracassado e cuidado pastoral que mudam scores de envio/missão/acolhimento. Não conclua "pouca prática/pouco envio" sem checar o final.

LACUNA FORMATIVA (regras §13 — "não desenvolvido" NÃO significa "falha"):
- ANTES de apontar qualquer lacuna, liste mentalmente as práticas e elementos concretos PRESENTES na mensagem; diferencie: ausente × disperso × presente-mas-não-sistematizado × sistematizado — só "ausente" é lacuna real;
- nenhuma pregação precisa tratar todos os temas: tema não pertinente à mensagem NÃO é deficiência dela;
- NUNCA escreva "não há caminho prático" / "sem método concreto" quando existem práticas concretas dispersas na mensagem. A formulação correta é "há práticas concretas (…), mas não organizadas como trilha sistemática" — distinga ausência de prática de ausência de SISTEMATIZAÇÃO;
- "notDevelopedInThisSermon": temas relevantes simplesmente não desenvolvidos NESTA mensagem (registro neutro de cobertura);
- "formativeComplement.status": use "expected_but_not_developed" SOMENTE quando a própria pregação criar a expectativa (ex.: anuncia aplicação prática e não entrega); "strong_identity_weak_practice"/"strong_doctrine_weak_method" quando o contraste for interno à mensagem; senão "not_applicable" ou "optional_complement";
- "corpusHypotheses": perguntas para verificar no CORPUS depois (ex.: "verificar se mensagens sobre santificação costumam ter identidade forte e método devocional baixo") — nunca conclusões.

FORMATO DE SAÍDA: responda APENAS com um objeto JSON válido (sem markdown), com a estrutura do v1 SEM "evidencias", mais "formation" e "gap_analysis":
{
  "texto_biblico_principal": "Livro Cap:Verso" | null,
  "tipo_de_pregacao": "expositiva_sequencial|expositiva_isolada|tematica_biblica|doutrinaria|pastoral_devocional|profetica_confrontativa|evangelistica|institucional_eclesiologica|testemunhal|motivacional_terapeutica|hibrida",
  "tema_central": "…",
  "temas_secundarios": ["…"],
  "doutrina_principal": "…" | null,
  "ontological_vs_pragmatic": "ontologico|equilibrado|pragmatico|nao_identificavel",
  "application_mode": "identity_being|generic_exhortation|concrete_practice|structured_method|balanced|not_identifiable",
  "discourse_mode": "expository|doctrinal|pastoral|therapeutic|prophetic|apologetic|systemic_critique|reconstructive_formative|devotional|mixed",
  "critique_share_estimate": "none|low|moderate|high|dominant",
  "critic_target": "abuso_religioso|legalismo|moralismo|mercado_gospel|barganha_financeira|lideranca_abusiva|institucionalismo|clericalismo|ativismo_religioso|politica_religiosa|idolatria_politica|hipocrisia_religiosa|triunfalismo|performatividade_religiosa|sectarismo|espiritualizacao_abusiva|outro|nao_identificavel",
  "critic_tone": "pastoral|profetico|terapeutico|ironico|combativo|academico|desmobilizador|misto|nao_identificavel",
  "healthy_or_demobilizing_critique": "healthy|potentially_demobilizing|mixed|not_identifiable",
  "political_critique_target": "partidarismo_religioso|messianismo_politico|nacionalismo_religioso|teologia_do_poder|confusao_igreja_estado|idolatria_de_lider_politico|uso_eleitoral_da_fe|outro|nao_identificavel",
  "sensitivity_level": "baixa|media|alta",
  "resumo_3_linhas": "…",
  "aplicacao_principal": "…" | null,
  "possivel_lacuna_formativa": "redigida como hipótese, nunca acusação" | null,
  "comentario_analitico": "…" | null,
  "confianca": "alta|media|baixa",
  "scores": { "<campo>": 0-5 | null, … (TODOS os campos do catálogo, respeitando a família — NUNCA omita uma chave: campo não avaliável recebe null EXPLÍCITO; ausência de chave invalida a resposta) },
  "formation": {
    "beliefsFormed": ["o que crer"], "identityFormed": ["quem ser"], "affectionsFormed": ["o que amar"],
    "practicesCalledFor": ["o que fazer"], "methodsOffered": ["como fazer — inclua o método pastoral IMPLÍCITO quando existir, qualificando-o (ex.: 'permitir a sondagem do Espírito → confessar → não resistir → descansar na promessa: método presente, porém pastoral/metafórico, não organizado como trilha'); só deixe [] quando não houver NENHUM passo, mesmo implícito"],
    "communityImplications": ["com quem"], "missionImplications": ["para onde ser enviado"], "hopePresented": ["…"],
    "dominantFormationMode": "${FORMATION_MODES.join("|")}",
    "discipleProfile": ["${DISCIPLE_PROFILES.join('","')}"] (somente os formados por ESTA mensagem)
  },
  "gap_analysis": {
    "notDevelopedInThisSermon": ["…"],
    "formativeComplement": { "status": "${COMPLEMENT_STATUSES.join("|")}", "theme": string | null, "reason": string | null },
    "corpusHypotheses": ["…"]
  }
}`;

  const user = `PREGAÇÃO A CODIFICAR
Título: ${input.title}
Série: ${input.series ?? "não identificada"}
Ano: ${input.year ?? "não identificado"}

MAPA ESTRUTURAL (Etapa A):
${input.structureMap}

RESUMO INTERPRETATIVO (Etapa B):
${input.interpretationSummary}

TRANSCRIÇÃO COMPLETA:
${input.transcriptText}`;

  return { system, user, version: FORMATIVE_PROMPT_VERSION };
}
