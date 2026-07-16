// Núcleo do motor bíblico determinístico (PIPELINE.md §2), extraído do script
// para ser testável. Duas passadas:
//   1. dígitos — "gênesis 1:26 a 31", "joão 15", "romanos 8.28-30";
//   2. números FALADOS por extenso (F do plano v4) — "lucas capítulo nove
//      versículo vinte e três" (transcrição de fala raramente traz dígitos).
// A conversão por extenso só acontece no padrão <livro> capítulo … — nunca em
// números soltos do texto (anti-falso-positivo).
import { BIBLE_BOOKS } from "./bible-books";

export interface DetectedReference {
  book: string;
  bookSlug: string;
  testament: string;
  chapter: number;
  verseStart: number | null;
  verseEnd: number | null;
  rawMatch: string;
  startIndex: number;
  endIndex: number;
}

export function fold(s: string): string {
  return s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
}

const VARIANTS: { pattern: string; slug: string }[] = [];
for (const book of BIBLE_BOOKS) {
  for (const v of book.variants) {
    VARIANTS.push({ pattern: fold(v), slug: book.slug });
  }
}
VARIANTS.sort((a, b) => b.pattern.length - a.pattern.length);

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const BOOK_ALTERNATION = VARIANTS.map((v) => escapeRe(v.pattern)).join("|");
const SLUG_BY_FOLDED = new Map(VARIANTS.map((v) => [v.pattern, v.slug]));
const BOOK_BY_SLUG = new Map(BIBLE_BOOKS.map((b) => [b.slug, b]));

// ── Números cardinais falados (1–176: Sl 119 tem 176 versos) ────────────────
const NUM_UNITS: Record<string, number> = {
  um: 1, uma: 1, dois: 2, duas: 2, tres: 3, quatro: 4, cinco: 5,
  seis: 6, sete: 7, oito: 8, nove: 9,
};
const NUM_TEENS: Record<string, number> = {
  dez: 10, onze: 11, doze: 12, treze: 13, catorze: 14, quatorze: 14, quinze: 15,
  dezesseis: 16, dezessete: 17, dezoito: 18, dezenove: 19,
};
const NUM_TENS: Record<string, number> = {
  vinte: 20, trinta: 30, quarenta: 40, cinquenta: 50, sessenta: 60,
  setenta: 70, oitenta: 80, noventa: 90,
};
const NUM_HUNDRED: Record<string, number> = { cem: 100, cento: 100 };
const ALL_NUM_WORDS = { ...NUM_UNITS, ...NUM_TEENS, ...NUM_TENS, ...NUM_HUNDRED };

const NUM_WORD_ALT = Object.keys(ALL_NUM_WORDS)
  .sort((a, b) => b.length - a.length)
  .join("|");
// sequência: "cento e setenta e seis", "vinte e tres", "nove"
const NUM_SEQ = `(?:${NUM_WORD_ALT})(?:\\s+e\\s+(?:${NUM_WORD_ALT}))*`;

// Converte "cento e setenta e seis" → 176. Retorna null para sequência incoerente.
export function parseSpokenNumber(seq: string): number | null {
  const tokens = fold(seq).split(/\s+/).filter((t) => t !== "e" && t.length > 0);
  if (tokens.length === 0) return null;
  let total = 0;
  let usedHundred = false;
  let usedTen = false;
  let usedUnit = false;
  for (const t of tokens) {
    if (t in NUM_HUNDRED) {
      if (usedHundred || usedTen || usedUnit) return null;
      total += NUM_HUNDRED[t];
      usedHundred = true;
    } else if (t in NUM_TEENS) {
      if (usedTen || usedUnit) return null;
      total += NUM_TEENS[t];
      usedTen = true;
      usedUnit = true; // teens ocupam dezena e unidade
    } else if (t in NUM_TENS) {
      if (usedTen || usedUnit) return null;
      total += NUM_TENS[t];
      usedTen = true;
    } else if (t in NUM_UNITS) {
      if (usedUnit) return null;
      total += NUM_UNITS[t];
      usedUnit = true;
    } else {
      return null;
    }
  }
  return total >= 1 && total <= 176 ? total : null;
}

// número em dígitos OU por extenso, dentro do padrão de referência
const NUM_ANY = `(\\d{1,3}|${NUM_SEQ})`;

// Passada 1 — dígitos: "gênesis 1:26 a 31" | "joão 15" | "gênesis capítulo 1 verso 26 a 31"
// (o texto é "dobrado" antes: sem acentos, minúsculo — por isso "capitulo"/"ate")
const REF_REGEX = new RegExp(
  `\\b(${BOOK_ALTERNATION})\\s+(?:capitulo\\s+)?(\\d{1,3})` +
    `(?:\\s*(?:[:.]|versiculos?\\s|versos?\\s)\\s*(\\d{1,3})(?:\\s*(?:-|a|ao|ate)\\s*(\\d{1,3}))?)?`,
  "gi"
);

// Passada 2 — fala: exige a palavra "capítulo" (âncora anti-falso-positivo);
// capítulo e versos aceitam dígito OU extenso.
const SPOKEN_REGEX = new RegExp(
  `\\b(${BOOK_ALTERNATION})\\s+capitulo\\s+${NUM_ANY}` +
    `(?:[\\s,]*(?:versiculos?|versos?)\\s+${NUM_ANY}(?:\\s+(?:a|ao|ate)\\s+${NUM_ANY})?)?`,
  "gi"
);

function toNumber(s: string | undefined): number | null {
  if (!s) return null;
  if (/^\d{1,3}$/.test(s)) {
    const n = parseInt(s, 10);
    return n >= 1 && n <= 176 ? n : null;
  }
  return parseSpokenNumber(s);
}

// Abreviações curtas (<=3 chars) exigem maiúscula inicial no texto original
// ("1Co", "Gn") — evita casar "as 3", "ex 2" em fala transcrita.
function acceptShortAbbrev(rawBook: string): boolean {
  return /^[0-9]?\s?[A-Z]/.test(rawBook.trim());
}

export function detectReferencesInText(text: string): DetectedReference[] {
  const folded = fold(text);
  const refs: DetectedReference[] = [];
  const seen = new Set<string>(); // dedup por posição (as passadas se sobrepõem)

  const push = (opts: { bookRaw: string; start: number; length: number; chapter: number | null; verseStart: number | null; verseEnd: number | null }) => {
    const slug = SLUG_BY_FOLDED.get(opts.bookRaw.toLowerCase());
    if (!slug || opts.chapter == null) return;
    const book = BOOK_BY_SLUG.get(slug)!;
    const rawOriginal = text.slice(opts.start, opts.start + opts.length);
    const bookOriginal = rawOriginal.slice(0, opts.bookRaw.length);
    if (opts.bookRaw.length <= 3 && !acceptShortAbbrev(bookOriginal)) return;
    const key = `${slug}:${opts.start}`;
    if (seen.has(key)) return;
    seen.add(key);
    refs.push({
      book: book.name,
      bookSlug: book.slug,
      testament: book.testament,
      chapter: opts.chapter,
      verseStart: opts.verseStart,
      verseEnd: opts.verseEnd,
      rawMatch: rawOriginal,
      startIndex: opts.start,
      endIndex: opts.start + opts.length,
    });
  };

  // A passada FALADA roda primeiro: no padrão misto ("capítulo 9 versículo
  // vinte e três") ela captura o versículo por extenso que a passada de
  // dígitos perderia — e o dedup por posição preserva o match mais rico.
  for (const m of folded.matchAll(SPOKEN_REGEX)) {
    const [full, bookRaw, chapterStr, verseStartStr, verseEndStr] = m;
    const chapter = toNumber(chapterStr);
    if (!chapter) continue;
    push({
      bookRaw,
      start: m.index ?? 0,
      length: full.length,
      chapter,
      verseStart: toNumber(verseStartStr),
      verseEnd: toNumber(verseEndStr),
    });
  }

  for (const m of folded.matchAll(REF_REGEX)) {
    const [full, bookRaw, chapterStr, verseStartStr, verseEndStr] = m;
    const chapter = toNumber(chapterStr);
    if (!chapter) continue;
    push({
      bookRaw,
      start: m.index ?? 0,
      length: full.length,
      chapter,
      verseStart: toNumber(verseStartStr),
      verseEnd: toNumber(verseEndStr),
    });
  }

  refs.sort((a, b) => a.startIndex - b.startIndex);
  return refs;
}
