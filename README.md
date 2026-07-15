# Casa da Rocha — Dashboard de Saúde Teológica e Formação Pastoral

Produto de dados (não uma análise em texto) que importa o backup do NotebookLM
da igreja **A Casa da Rocha** (263 pregações do YouTube com transcrição
completa, 2020–2026), estrutura cada pregação em banco de dados, permite
codificação teológica/pastoral com evidências textuais e gera dashboards
auditáveis com *drill-down* até a fonte original.

> Metáfora do produto: um **"exame de sangue" pastoral** — não acusa, não julga
> intenção, não inventa dado; mostra padrões, mostra evidências e permite clicar
> e conferir a fonte.

Pergunta central: *«A Casa da Rocha está formando uma igreja saudável em
ortodoxia, ortopraxia, espiritualidade, comunhão, missão, maturidade e
corresponsabilidade?»*

## Stack

- **Next.js** (App Router) + **TypeScript**
- **Tailwind CSS** + shadcn/ui
- **Prisma ORM** + **SQLite** (MVP) → PostgreSQL/Supabase (deploy futuro)
- **Recharts** (gráficos) + TanStack Table (tabelas)
- Scripts de importação/NLP em TypeScript (Node); validação com **Zod**
- Testes com **Vitest**

## Começando

```bash
npm install
cp .env.example .env          # preencha os valores reais (NÃO versione o .env)
npx prisma migrate dev        # cria o banco SQLite local
npm run dev                   # http://localhost:3000
```

### Scripts

| Comando            | Descrição                                             |
| ------------------ | ----------------------------------------------------- |
| `npm run dev`      | Servidor de desenvolvimento                           |
| `npm run build`    | Build de produção                                     |
| `npm start`        | Servidor de produção                                  |
| `npm run lint`     | ESLint                                                |
| `npm run test`     | Testes (Vitest)                                       |
| `npm run import`   | Importa o backup do NotebookLM (`data/raw/…`)         |
| `npm run pipeline` | Executa o pipeline de análise                         |
| `npm run export`   | Exporta CSV                                            |

## Dados sensíveis

Este repositório **não versiona** dados brutos. O backup do NotebookLM
(`data/raw/`) contém transcrições sensíveis e é mantido fora do controle de
versão (ver `.gitignore`). Coloque o arquivo de backup localmente em
`data/raw/` antes de rodar `npm run import`. Segredos vão apenas no `.env`
(há um `.env.example` como referência).

## Documentação

Toda a documentação de produto e metodologia está em [`docs/`](docs/):
`BLUEPRINT.md`, `DATA_AUDIT.md`, `DATA_MODEL.md`, `CODEBOOK.md`,
`METHODOLOGY.md`, `PIPELINE.md`, `DASHBOARD_SPEC.md`, `ROADMAP.md` e outros.
As instruções para agentes de código estão em [`CLAUDE.md`](CLAUDE.md) e
[`AGENTS.md`](AGENTS.md).

## Princípios inegociáveis

1. Não inventar percentuais — todo dado final vem de pregações codificadas.
2. Não inferir intenção do pregador; é um raio-x da **dieta formativa** da igreja.
3. Separar sempre **presença**, **centralidade** e **densidade**.
4. Todo score alto exige evidência textual; todo gráfico permite *drill-down*.

---

Extraído do monorepo `brunolmonteiro1/App` (preservando o histórico Git da pasta
`casa-rocha-dashboard/`). O `.env` e a pasta `data/raw/` foram removidos de todo
o histórico por segurança.
