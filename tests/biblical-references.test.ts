// F (plano v4) — detector bíblico: dígitos + números falados por extenso.
import { describe, expect, it } from "vitest";
import { detectReferencesInText, parseSpokenNumber } from "@/lib/biblical-references";

describe("parseSpokenNumber", () => {
  it("converte cardinais falados", () => {
    expect(parseSpokenNumber("nove")).toBe(9);
    expect(parseSpokenNumber("vinte e três")).toBe(23);
    expect(parseSpokenNumber("doze")).toBe(12);
    expect(parseSpokenNumber("cento e setenta e seis")).toBe(176);
    expect(parseSpokenNumber("cem")).toBe(100);
    expect(parseSpokenNumber("quarenta e cinco")).toBe(45);
  });

  it("rejeita sequências incoerentes ou fora da faixa", () => {
    expect(parseSpokenNumber("nove vinte")).toBeNull(); // unidade antes de dezena
    expect(parseSpokenNumber("vinte e trinta")).toBeNull();
    expect(parseSpokenNumber("banana")).toBeNull();
  });
});

describe("detectReferencesInText — dígitos (comportamento existente)", () => {
  it("detecta forma clássica com capítulo e versos", () => {
    const refs = detectReferencesInText("como está em Gênesis 2:16-17 e também João 15");
    expect(refs).toHaveLength(2);
    expect(refs[0]).toMatchObject({ bookSlug: "genesis", chapter: 2, verseStart: 16, verseEnd: 17 });
    expect(refs[1]).toMatchObject({ chapter: 15, verseStart: null });
  });

  it("não casa livro sem número (anti-falso-positivo)", () => {
    expect(detectReferencesInText("no evangelho de Lucas Jesus fala de graça")).toHaveLength(0);
  });
});

describe("detectReferencesInText — fala por extenso (F)", () => {
  it("detecta 'lucas capítulo nove versículo vinte e três'", () => {
    const refs = detectReferencesInText("aí em lucas capítulo nove versículo vinte e três jesus diz");
    expect(refs).toHaveLength(1);
    expect(refs[0]).toMatchObject({ bookSlug: "lucas", chapter: 9, verseStart: 23, verseEnd: null });
  });

  it("detecta intervalo falado 'hebreus capítulo doze versos um a três'", () => {
    const refs = detectReferencesInText("olha hebreus capítulo doze versos um a três fala disso");
    expect(refs).toHaveLength(1);
    expect(refs[0]).toMatchObject({ bookSlug: "hebreus", chapter: 12, verseStart: 1, verseEnd: 3 });
  });

  it("forma mista: capítulo em dígito e versículo falado", () => {
    const refs = detectReferencesInText("em lucas capítulo 9 versículo vinte e três está escrito");
    expect(refs).toHaveLength(1);
    expect(refs[0]).toMatchObject({ bookSlug: "lucas", chapter: 9, verseStart: 23 });
  });

  it("número falado SOLTO (sem 'capítulo') não vira referência", () => {
    expect(detectReferencesInText("lucas tinha vinte e três anos naquele tempo")).toHaveLength(0);
  });

  it("não duplica quando as duas passadas casam o mesmo trecho", () => {
    const refs = detectReferencesInText("gênesis capítulo 1 verso 26 mostra a criação");
    expect(refs).toHaveLength(1);
    expect(refs[0]).toMatchObject({ bookSlug: "genesis", chapter: 1, verseStart: 26 });
  });
});
