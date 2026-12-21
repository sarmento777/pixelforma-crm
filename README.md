# PixelForma CRM

CRM de prospecção para a PixelForma®, com foco inicial em hamburguerias no Brasil. O projeto ajuda a identificar negócios que podem se beneficiar de um site próprio, preparar uma abordagem personalizada e acompanhar cada oportunidade até o fechamento.

**Status:** planejamento e documentação inicial. A implementação do aplicativo é a próxima etapa.

## Como funciona

1. Cadastre ou importe leads por CSV. Use a descoberta por região quando houver um provedor habilitado.
2. Filtre as empresas e veja a pontuação comercial com a explicação de cada critério.
3. Gere um diagnóstico e um rascunho de abordagem para WhatsApp, Instagram ou ligação.
4. Revise o texto, faça o contato manualmente e registre o resultado.
5. Acompanhe a oportunidade pelo Kanban e agende o próximo follow-up.

## Stack prevista

| Camada | Tecnologia |
| --- | --- |
| Aplicativo web | Next.js App Router, TypeScript, Tailwind CSS e shadcn/ui |
| Dados e autenticação | Supabase Postgres e Auth com RLS |
| Diagnóstico e rascunhos | Anthropic Messages API, usando Claude Haiku 5.5 por padrão |
| Localidades e descoberta | IBGE e provedores autorizados, com Google Places (New) opcional |
| Hospedagem | Vercel |

## Documentação

- [Especificação do projeto](ESPECIFICACAO.md) — escopo, regras e critérios de aceite.
- [Instruções para o agente](AGENTS.md) — início da implementação no Claude Console, Claude Code ou outro agente de desenvolvimento.

