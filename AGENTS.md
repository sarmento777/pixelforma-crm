# Instruções de desenvolvimento

Leia o [README](README.md) e a [especificação](ESPECIFICACAO.md) antes de editar.

1. Inspecione o repositório e apresente um plano curto com arquitetura, schema, fila e ordem de entrega. Após o plano, prossiga com a implementação.
2. Comece pela jornada com dados fictícios: login, importação, tabela, ficha e Kanban. Em seguida, implemente score, histórico, exportação e IA. Integrações pagas entram depois que a jornada local estiver funcional.
3. Preserve o trabalho existente. Mantenha credenciais no servidor e fora do Git. Atualize o README com os passos de instalação e deploy conforme forem implementados.
4. Execute lint, typecheck, testes e build. Documente o que foi verificado, o que usa simulação e o que depende de credenciais ou de autorização externa.

O agente de desenvolvimento implementa o aplicativo. Dentro do CRM, use Claude Haiku 5.5 via Anthropic Messages API para produzir diagnóstico e rascunhos. Mantenha o modelo configurável em `ANTHROPIC_MODEL`, com padrão `claude-haiku-5-5`.

