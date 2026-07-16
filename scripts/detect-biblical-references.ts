// Motor bíblico determinístico (PIPELINE.md §2): detecta referências
// "Livro Capítulo[:.]Verso[-a Verso]" em pt-BR — em dígitos E faladas por
// extenso ("lucas capítulo nove versículo vinte e três") — e grava
// BiblicalReference. Núcleo testável em lib/biblical-references.ts.
// Uso: npx tsx scripts/detect-biblical-references.ts

import { prisma } from "../lib/db";
import { detectReferencesInText } from "../lib/biblical-references";

async function main() {
  const sermons = await prisma.sermon.findMany({
    where: { isSermon: true },
    select: { id: true, transcriptText: true },
  });
  console.log(`Detectando referências em ${sermons.length} transcrições…`);

  let total = 0;
  for (const s of sermons) {
    await prisma.biblicalReference.deleteMany({ where: { sermonId: s.id } });
    const refs = detectReferencesInText(s.transcriptText).map((r) => ({ ...r, sermonId: s.id }));
    if (refs.length) await prisma.biblicalReference.createMany({ data: refs });
    total += refs.length;
  }

  const byBook = await prisma.biblicalReference.groupBy({
    by: ["book"],
    _count: true,
    orderBy: { _count: { book: "desc" } },
    take: 10,
  });
  console.log(`Total de referências: ${total}`);
  console.log("Top 10 livros:", byBook.map((r) => `${r.book}(${r._count})`).join(" · "));
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
