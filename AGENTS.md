# AGENTS.md

Instruções para agentes de código (Claude Code, Copilot, Cursor, etc.) que
trabalham neste repositório. A referência canônica e completa é
[`CLAUDE.md`](CLAUDE.md) — leia antes de qualquer implementação. Este arquivo
resume as regras que todo agente deve respeitar.

## Ordem obrigatória de desenvolvimento

1. **Primeiro** a base auditável (banco, importação, telas, codebook).
2. **Depois** codificar as pregações (lexical → IA em lotes → revisão humana).
3. **Só depois** gerar percentuais finais e conclusões.

Nunca comece pelo relatório. Nunca invente percentuais.

## Regras metodológicas inegociáveis

- Todo dado final vem de pregações codificadas — nada de números inventados.
- Não inferir intenção do pregador; avaliamos a **dieta formativa**, não a pessoa.
- Separar sempre **presença**, **centralidade** e **densidade**.
- Score alto exige evidência textual; proveniência em camadas
  (`lexical` / `ai_coded` / `reviewed`).
- Todo gráfico permite *drill-down* até as pregações e trechos de origem.

## Segurança

- **Nunca** versione: `.env`, chaves, tokens, senhas, service accounts
  (`*-sa.json`, `service-account*.json`), bancos (`*.db` / `*.sqlite`) e
  `data/raw/` (transcrições sensíveis). Apenas `.env.example` é versionado.
- Segredos vêm de variáveis de ambiente (ver `.env.example`).

## Fluxo de trabalho

```bash
npm install
npm run lint      # ESLint
npm run test      # Vitest (10 arquivos de teste)
npm run build     # Next.js build
```

Rode `lint` e `test` antes de commitar. Não refatore código não relacionado à
sua tarefa.
