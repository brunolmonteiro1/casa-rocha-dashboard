// Agregação DETERMINÍSTICA do gap_analysis da Etapa C (formative) para o Modo
// Diagnóstico Interno, sob as regras G3 do relatório executivo (lib/report.ts):
//  · "não desenvolvido nesta pregação" é registro NEUTRO de cobertura — só vira
//    hipótese de ponto cego com RECORRÊNCIA mínima no conjunto filtrado;
//  · a saída é sempre HIPÓTESE a validar (linguagem incluída no consumidor),
//    nunca conclusão; ausência de tema não é acusação;
//  · nada é inferido: só contagem de temas que o próprio modelo registrou por
//    pregação, com denominador explícito.

export interface SermonGaps {
  notDeveloped: string[]; // gap_analysis.notDevelopedInThisSermon da pregação
}

export interface GapHypothesis {
  theme: string; // grafia mais frequente observada
  count: number; // pregações onde o tema foi registrado como não desenvolvido
  denominator: number; // pregações codificadas consideradas
}

const norm = (s: string) =>
  s
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .replace(/\s+/g, " ");

// Mesma régua de recorrência do G3 (report.ts): mínimo 3, ou 30% do conjunto.
export function minRecurrence(denominator: number): number {
  return Math.min(Math.max(3, Math.ceil(denominator * 0.3)), Math.max(denominator, 1));
}

export function aggregateGapHypotheses(
  perSermon: SermonGaps[],
  denominator: number,
  maxItems = 8
): GapHypothesis[] {
  const counts = new Map<string, { theme: string; sermons: number }>();
  for (const g of perSermon) {
    const seen = new Set<string>(); // o mesmo tema 2× na mesma pregação conta 1
    for (const raw of g.notDeveloped) {
      const key = norm(String(raw ?? ""));
      if (!key || seen.has(key)) continue;
      seen.add(key);
      const acc = counts.get(key) ?? { theme: String(raw).trim(), sermons: 0 };
      acc.sermons += 1;
      counts.set(key, acc);
    }
  }
  const min = minRecurrence(denominator);
  return [...counts.values()]
    .filter((c) => c.sermons >= min)
    .sort((a, b) => b.sermons - a.sermons || a.theme.localeCompare(b.theme))
    .slice(0, maxItems)
    .map((c) => ({ theme: c.theme, count: c.sermons, denominator }));
}

export function formatGapHypothesis(g: GapHypothesis): string {
  return `«${g.theme}» registrado como não desenvolvido em ${g.count} de ${g.denominator} pregações codificadas — hipótese de lacuna formativa a validar (não é acusação; tema não pertinente a uma mensagem não é deficiência dela).`;
}
