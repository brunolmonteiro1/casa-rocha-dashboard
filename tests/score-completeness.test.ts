// B2 — completude do catálogo de scores ANTES do parse tolerante.
// Regras do plano: chave ausente ≠ null; tipo inválido nunca é descartado
// em silêncio; missing > 0 nunca pode virar SUCCESS.
import { describe, expect, it } from "vitest";
import { assessScoreCompleteness } from "@/lib/coding/schema";
import { SCORE_FIELD_NAMES } from "@/lib/coding/score-fields";

function fullScores(value: number | null = 3): Record<string, number | null> {
  const rec: Record<string, number | null> = {};
  for (const f of SCORE_FIELD_NAMES) rec[f] = value;
  return rec;
}

describe("assessScoreCompleteness (B2)", () => {
  it("catálogo completo com inteiros 0–5 é completo", () => {
    const c = assessScoreCompleteness(fullScores(4));
    expect(c.complete).toBe(true);
    expect(c.numeric).toBe(SCORE_FIELD_NAMES.length);
    expect(c.missing).toBe(0);
    expect(c.invalidType).toBe(0);
  });

  it("null explícito conta como preenchido (não aplicável), não como ausente", () => {
    const rec = fullScores(3);
    rec[SCORE_FIELD_NAMES[0]] = null;
    const c = assessScoreCompleteness(rec);
    expect(c.complete).toBe(true);
    expect(c.nullCount).toBe(1);
    expect(c.numeric).toBe(SCORE_FIELD_NAMES.length - 1);
  });

  it("chave ausente NÃO é null: entra em missingScoreFields e invalida", () => {
    const rec = fullScores(3);
    delete rec[SCORE_FIELD_NAMES[2]];
    delete rec[SCORE_FIELD_NAMES[5]];
    const c = assessScoreCompleteness(rec);
    expect(c.complete).toBe(false);
    expect(c.missing).toBe(2);
    expect(c.missingScoreFields).toContain(SCORE_FIELD_NAMES[2]);
    expect(c.missingScoreFields).toContain(SCORE_FIELD_NAMES[5]);
  });

  it("tipo inválido é registrado, nunca descartado em silêncio", () => {
    const rec = fullScores(2) as Record<string, unknown>;
    rec[SCORE_FIELD_NAMES[1]] = "4"; // string
    rec[SCORE_FIELD_NAMES[3]] = 7; // fora da escala
    rec[SCORE_FIELD_NAMES[4]] = 3.5; // não inteiro
    const c = assessScoreCompleteness(rec);
    expect(c.complete).toBe(false);
    expect(c.invalidType).toBe(3);
    expect(c.invalidTypeFields.map((f) => f.field)).toEqual([
      SCORE_FIELD_NAMES[1],
      SCORE_FIELD_NAMES[3],
      SCORE_FIELD_NAMES[4],
    ]);
  });

  it("scores ausentes por inteiro (objeto vazio ou não-objeto) marcam tudo como missing", () => {
    expect(assessScoreCompleteness({}).missing).toBe(SCORE_FIELD_NAMES.length);
    expect(assessScoreCompleteness(undefined).missing).toBe(SCORE_FIELD_NAMES.length);
    expect(assessScoreCompleteness([1, 2, 3]).missing).toBe(SCORE_FIELD_NAMES.length);
  });
});
