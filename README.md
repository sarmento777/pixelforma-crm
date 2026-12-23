# PixelForma® CRM

CRM de prospecção da PixelForma para negócios locais (início: hamburguerias). Descobre ou importa leads, calcula um score de oportunidade explicável, gera abordagens específicas com IA, abre o canal e acompanha o contato até o fechamento.

Jornada: **região ou CSV → revisar leads → entender o score → gerar/editar abordagem → abrir o canal → registrar resultado → agendar follow-up.**

---

## Início rápido (modo local, sem nenhuma credencial)

```bash
npm install
npm run dev            # http://localhost:3000
```

Sem `DATABASE_URL`, o app sobe em **modo local**:

- Postgres embutido (**PGlite**, Postgres real em WASM) em `.data/pglite`, com as mesmas migrations e políticas RLS da produção.
- Duas contas demo fictícias (A e B) para conferir o isolamento.
- Seed fictício (nomes, telefones e avaliações inventados, marcados como `[SIMULADO]`).
- Provedor de descoberta **simulado** e gerador de mensagens **simulado** — sinalizados na interface como “Simulado/Resposta simulada”. Custos exibidos são simulados.

Para zerar: apague `.data/`.

## Usar no seu PC com leads reais

O modo local também serve para trabalhar de verdade, com os dados guardados só no seu computador.

1. Instale o [Node.js 22 LTS](https://nodejs.org).
2. Inicie com o atalho:
   - **Windows:** dois cliques em `scripts\iniciar-crm.bat`.
   - **macOS/Linux:** `./scripts/iniciar-crm.sh`.

   Na primeira vez, ele cria o `.env.local` com `LOCAL_SEED=false` (sem leads fictícios), `LOCAL_DATA_DIR=.data/real` e um `LOCAL_SESSION_SECRET` gerado na hora. Depois instala as dependências, inicia o app e abre http://localhost:3000. Um `.env.local` existente nunca é sobrescrito. Deixe a janela aberta enquanto usa; feche para parar.
3. Entre com a **Conta Demo A**. Ela começa vazia.
4. Traga os leads:
   - **Importar lista:** preencha `exemplos/modelo-leads.csv` no Excel e envie o **próprio arquivo .xlsx** em *Importar leads* (até 5 MB). Não precisa salvar como CSV. A primeira planilha é lida; fórmulas entram com o valor calculado. Também aceita CSV (vírgula ou ponto e vírgula, Excel ou Google Sheets). As colunas já são reconhecidas.
     - **Antes de digitar telefones e códigos** (ex.: código IBGE, ID externo), selecione as colunas e formate como **Texto**. Se o Excel guardar um número, zeros à esquerda se perdem (ex.: `00123` vira `123`). Números com vírgula (ex.: nota `4,6`) são lidos normalmente.
   - **Cadastro manual:** Leads → Novo lead.
   - **Descoberta automática gratuita (Overture Maps):** em *Descoberta*, escolha “Overture Maps”, a UF e a cidade (ou o estado inteiro) e clique em *Iniciar descoberta*. Não precisa de chave nem tem custo (ver “Descoberta pelo Overture Maps”).
   - **Empresas recém-abertas no Brasil inteiro (CNPJ da Receita):** em *Descoberta*, quadro “Base do CNPJ”, clique em *Baixar base do CNPJ* (uma vez). Depois escolha o provedor “Receita Federal — novas empresas”, a atividade (CNAE), o período e a região (ver “Novas empresas pelo CNPJ”).
   - **Google Places:** exige chave e permissões (ver “Configurar Google Places”).
5. **IA de verdade (opcional):** no `.env.local`, troque `# ANTHROPIC_API_KEY=sk-ant-...` por `ANTHROPIC_API_KEY=sua-chave` e reinicie. Sem a chave, a geração continua simulada e sinalizada na tela.
   - Se aparecer `SELF_SIGNED_CERT_IN_CHAIN`, um antivírus (ex.: Kaspersky) está inspecionando o HTTPS. O `iniciar-crm.bat` já inicia o Node com `--use-system-ca` (Node 22.15+), para ele confiar nos mesmos certificados que o Windows e o navegador. Se continuar, atualize o Node ou adicione `api.anthropic.com` às exclusões de verificação de conexões seguras do antivírus. Nunca use `NODE_TLS_REJECT_UNAUTHORIZED=0`.
6. **Backup:** copie a pasta `.data/real` de vez em quando. Apagá-la apaga seus leads.

O `.env.local` e a pasta `.data/` estão no `.gitignore`; um teste do CI falha se algum arquivo versionado contiver um segredo de sessão preenchido ou uma chave `sk-ant-`.

## Verificações

```bash
npm run lint
npm run typecheck
npm test               # Vitest: domínio + Postgres real (PGlite) com RLS
npm run build
# Demonstração ponta a ponta em navegador real (opcional):
npm start -- -p 3100 & node scripts/e2e-local.mjs   # requer Chrome (CHROME_PATH)
```

---

## Arquitetura

| Camada | Escolha |
|---|---|
| Web | Next.js 16 (App Router, Server Actions), TypeScript, Tailwind 4, componentes no estilo shadcn/ui em `src/components` |
| Dados | Supabase Postgres via `DATABASE_URL` (pooler, modo transação). Local/testes: PGlite |
| Auth | Supabase Auth (e-mail/senha). Local: contas demo com cookie assinado (HMAC) |
| Isolamento | **Toda** consulta de usuário roda numa transação com `set local role authenticated` + `request.jwt.claims` → o RLS do Postgres se aplica. Além disso, cada query filtra `account_id` |
| Fila | Postgres (`job_units` + `FOR UPDATE SKIP LOCKED`) |
| IA | Anthropic Messages API com saída estruturada (tool use) e validação no backend |
| Descoberta | Google Places API (New) — Text Search com máscara de campos; provedor simulado no modo local |
| Regiões | API de localidades do IBGE (com lista reduzida embutida para uso offline) |

Pastas principais:

```
supabase/migrations/      schema + RLS (fonte única para produção, local e testes)
db/local/                 shim mínimo do Supabase (roles + auth.uid()) só para PGlite
prompts/abordagem.v1.md   prompt de sistema da IA (editável)
src/lib/domain/           regras puras: score, telefone, CSV, exportação, SSRF, preços, proveniência
src/lib/ai/               fatos com IDs, validação, geração (Anthropic e simulada)
src/lib/providers/        Places (real e simulado), IBGE
src/lib/queue/            worker da fila, provedores habilitados
src/lib/server/           serviços (leads, importação, mensagens, contato, jobs, limites)
src/app/                  páginas, Server Actions e rotas de API
tests/                    testes (tests/db usa Postgres real com RLS)
```

### Tabelas

`accounts`, `account_members`, `account_settings` (pesos/faixas/preferências/orçamento), `leads` (com `field_sources` = proveniência por campo e `manual_overrides`), `dnc_registry` (oposição persistente), `lead_evidence`, `message_versions`, `interactions` (histórico), `jobs`, `job_units`, `provider_calls`, `imports`, `import_rows`, `usage_counters`. Todas com RLS (`is_member(account_id)`); `anon` não tem privilégio nenhum. Não há arquivos persistidos (CSV é processado em memória e exportações são geradas sob demanda), portanto **não há buckets de Storage nem políticas de Storage**.

---

## Decisões que afetam funcionamento, custo ou deploy

1. **Fila no próprio Postgres, sem serviço extra.** Unidades de trabalho com lease (`locked_until`), `SKIP LOCKED`, tentativas, backoff exponencial com *full jitter* e respeito a `Retry-After`. Checkpoint por página do Text Search na mesma transação dos leads; `upsert` por `(conta, provedor, ID externo)` → retomar não duplica.
2. **Consumidor da fila acionado de três formas:** (a) `after()` logo após criar/retomar um job (processa ~25 s); (b) a tela do job chama `/api/jobs/:id?avancar=1` a cada 3 s enquanto aberta (só unidades da conta do usuário); (c) **Vercel Cron** em `/api/queue/run` (protegido por `CRON_SECRET`). O estado fica no banco, então o progresso independe da aba.
3. **Cron e plano da Vercel.** No **Hobby**, cron roda no máximo 1×/dia (expressões mais frequentes falham no deploy), por isso o `vercel.json` vem com `17 6 * * *`. No **Pro**, troque para `*/2 * * * *` para jobs longos (estado/Brasil) avançarem sem aba aberta. Alternativas no Hobby: Vercel Schedules (verifique a frequência disponível no seu plano) ou um agendador externo chamando `/api/queue/run` com o header `Authorization: Bearer $CRON_SECRET`.
4. **Orçamento atômico.** Antes de cada requisição paga: `update jobs set reserved_usd = reserved_usd + custo where reserved_usd + custo <= budget_cap_usd` — e uma `CHECK` no banco impede reservar acima do teto mesmo com escrita direta. Ao não conseguir reservar, o job **pausa** e pede confirmação para ampliar o teto. Reservas não são devolvidas (conservador).
5. **Chamadas de resultado incerto.** Cada chamada externa é gravada como `pendente` **antes** de sair. Falha de rede ou processo interrompido → `incerto` e **contada no gasto** (pode ter sido cobrada). A estimativa inclui folga para retentativas.
6. **Text Search Enterprise em vez de Pro + Place Details por lead.** Telefone, site, nota e nº de avaliações exigem SKU Enterprise. Uma página do Text Search Enterprise (até 20 lugares) custa US$ 0,035 → ~US$ 0,00175/lead; Place Details por lead custaria ≥ US$ 0,018. Avaliações (Atmosphere) ficam **sob demanda** na ficha. Preços em `src/lib/domain/pricing.ts`, tabela consultada em **2026-12-21** (o SKU de Place Details Enterprise + Atmosphere está marcado como *não verificado*).
7. **Cota gratuita é hipótese explícita** e não é descontada da estimativa.
8. **Limite de 60 resultados** por consulta é tratado como sinal de cobertura parcial: a unidade fica como “limite” e é subdividida por subdistritos/distritos do IBGE quando existirem (senão, marcada como parcial).
9. **IA no servidor, com fatos identificados.** Cada fato recebe um ID (`fato:nota`, `ev:2`); a saída precisa citar IDs existentes. Validação no backend: formato (Zod), limite por canal (WhatsApp ≤ 400; Instagram ≤ 300; ligação 50–110 palavras), sem links, sem pedido de reunião, sem promessas, saudação com o nome do negócio, pergunta final, “recorrente” só com ≥ 2 evidências. Uma retentativa com o motivo da reprovação; depois, estado `erro`. Sem fatos suficientes, **não chama o modelo** e retorna “Dados insuficientes” com o dado que falta.
10. **Reuso de geração** por hash de (fatos, canal, tom, versão do prompt, modelo). “Regenerar” cria nova versão; edição manual cria versão `editado` com `parent_id`.
11. **WhatsApp exige autorização registrada.** Celular válido marca WhatsApp como *provável*; confirmação do canal e autorização de contato são campos separados. `wa.me` só abre com autorização registrada.
12. **“Não contatar” persistente.** Ao marcar, as chaves do lead (telefone E.164, provedor+ID externo, nome+cidade+endereço) vão para `dnc_registry`; um trigger reaplica a marcação em inserções/atualizações — inclusive reimportação e atualização do provedor — e impede desmarcar sem limpar o registro.
13. **Correções manuais prevalecem.** Campos editados entram em `manual_overrides`; upserts do provedor e mesclas de CSV não os sobrescrevem.
14. **Retenção por campo.** O `place_id` fica; localização expira em `PLACES_RETENTION_LOCATION_DAYS`; demais conteúdos só são gravados se `retencao` estiver autorizado e `PLACES_RETENTION_CONTENT_DAYS > 0`. O worker apaga campos vencidos a cada execução (correções manuais ficam). Não há TTL genérico da resposta inteira.
15. **Exportação**: todos os resultados do filtro (até 20 mil), campos sem permissão `exportacao` saem como `[não exportável]`, e valores que começam com `= + - @` (e variantes) recebem apóstrofo (CSV injection). No XLSX os valores são gravados como texto literal.
16. **Overture Maps como fonte gratuita de descoberta.** Dados abertos (CDLA-Permissive-2.0 / Apache-2.0) que podem ser guardados, usados no score, na IA e exportados, sem expiração (`field_sources.source = "overture"`). Não trazem nota, avaliações nem horário: esses campos ficam sem registro (desconhecidos, não “ausentes”), por isso o score desses leads tende a ser menor. Detalhes em “Descoberta pelo Overture Maps”.
17. **CNPJ só no modo local, com índice próprio em vez de banco.** A base da Receita tem dezenas de GB descompactada; o CRM lê os .zip em fluxo (sem descompactar no disco), guarda só as empresas ativas recentes num NDJSON compactado e apaga os .zip. Busca = uma varredura do índice (segundos), com cache da prévia. No Supabase/Vercel o provedor fica desligado (`CNPJ_ENABLED`).

---

## Lista de leads: mais chances, limite e exclusão em lote

- **Mais chances de fechar** (botão acima dos filtros, `chances=1`): mostra só leads contatáveis em aberto (sem “Não contatar”, fora de *Fechado* e *Perdido*, score > 0 e com telefone, Instagram ou e-mail). Ordena por score; no empate, quem está mais avançado no funil (proposta, reunião, respondeu, contatado), depois quem tem telefone e mais avaliações. A exportação CSV/XLSX segue o mesmo filtro e ordem.
- **Mostrar por página**: 10, 25, 50, 100, 250 ou 500.
- **Excluir…**: apaga os leads da página visível ou todos os do filtro atual (até 20.000), com confirmação digitando EXCLUIR. O servidor refaz a busca e só apaga se a quantidade for a mesma que estava na tela. Histórico e mensagens vão junto; o registro de “Não contatar” continua bloqueando quem voltar.

## Descoberta pelo Overture Maps (gratuita)

O [Overture Maps](https://overturemaps.org) publica todo mês uma base aberta com mais de 60 milhões de lugares (nome, categoria, endereço, telefone, site e redes sociais). O CRM lê essa base direto dos arquivos públicos, sem chave e sem custo:

1. O catálogo STAC (`stac.overturemaps.org`) informa a versão mais recente e o retângulo de cada arquivo GeoParquet.
2. Do contorno oficial do município (API de malhas do IBGE) sai o retângulo da busca.
3. Só os rodapés dos arquivos que cruzam esse retângulo são lidos (requisições `Range`); as estatísticas de `bbox` de cada grupo de linhas apontam quais grupos baixar. O CRM recusa respostas que não sejam parciais (206), para nunca baixar um arquivo inteiro.
4. Cada lugar passa por: dentro do polígono do município, confiança ≥ `OVERTURE_MIN_CONFIDENCE` (padrão 0,5), não fechado permanentemente e compatível com o termo (categoria `burger` etc. ou, por nome, só se a categoria for de comida, para não pegar “Novo Hamburgo Imóveis”).
5. O plano (grupos a ler) fica no checkpoint da unidade; cada grupo é gravado na mesma transação do checkpoint. A unidade devolve a vez à fila a cada ~15 s, então pausar, cancelar e retomar funcionam e nada é duplicado (`upsert` por `overture` + ID GERS).

Escopos: **cidade** e **estado** (o estado pede confirmação; pode baixar algumas centenas de MB). **Brasil inteiro** fica desligado. Variáveis: `OVERTURE_ENABLED`, `OVERTURE_MIN_CONFIDENCE`, `OVERTURE_RELEASE` (fixar versão).

**Atribuição e licença.** Os dados são © Overture Maps Foundation, sob CDLA-Permissive-2.0 e Apache-2.0. Ao repassar uma exportação com esses leads, inclua essa atribuição. A LGPD continua valendo: telefone de MEI costuma ser pessoal, então use “Não contatar” e a base legal adequada.

**Teste rápido no seu PC (não grava nada):** `npm run overture:testar -- 4310207 hamburgueria` mostra a versão, quantos MB foram baixados e os primeiros resultados para o código IBGE informado.

## Novas empresas pelo CNPJ (gratuito, só no modo local)

A Receita Federal publica todo mês os dados abertos do CNPJ (todas as empresas do Brasil). O CRM usa isso para achar **empresas abertas recentemente**, que em geral ainda não têm site.

**Atualização e limpeza automáticas.** Na primeira vez, o usuário clica em *Baixar base do CNPJ* (cerca de 7 GB em dezembro de 2026: `Estabelecimentos*.zip`, `Empresas*.zip` e `Municipios.zip`). O CRM:
1. descobre o mês mais recente no compartilhamento WebDAV público da Receita (`arquivos.receitafederal.gov.br`; endereço e token configuráveis em `CNPJ_WEBDAV_URL` e `CNPJ_SHARE_TOKEN`, porque a Receita já mudou isso em 2026);
2. baixa os arquivos com retomada (`Range`): se o programa fechar, continua de onde parou;
3. monta um **índice local** (`.data/cnpj/indice-AAAA-MM.ndjson.gz`) só com estabelecimentos **ativos** abertos nos últimos `CNPJ_JANELA_DIAS` dias (padrão 180), com nome (fantasia ou razão social **sem o CPF** do MEI), CNAE principal e secundários, endereço, município (relacionado ao código IBGE pelo nome), telefones e e-mail;
4. **apaga os .zip** baixados e qualquer índice ou download de meses anteriores. Fica só o índice do mês atual (algumas centenas de MB).

**Outro disco.** Para guardar a base em outro disco (ex.: `D:`), crie `.data/cnpj-config.json` com `{"pasta": "D:\\PixelForma\\cnpj"}` ou use `CNPJ_DATA_DIR`. Ao começar a baixar na pasta nova, o CRM apaga a pasta padrão antiga (`.data/cnpj`). A pasta em uso aparece no quadro “Base do CNPJ”.

Depois disso, toda vez que a aba Descoberta abre, o CRM confere (no máximo a cada 6 h) se a Receita publicou um mês novo; se sim, baixa, troca o índice e apaga o antigo sozinho (`CNPJ_AUTO_ATUALIZAR=false` desliga). Também dá para rodar pelo terminal: `npm run cnpj:atualizar`.

**Busca.** Provedor “Receita Federal — novas empresas”: grupo de atividade (lanchonetes e hamburguerias, restaurantes e pizzarias, delivery, bares, padarias, salões) ou códigos CNAE livres, “abertas nos últimos 30/60/90/180/365 dias”, cidade, estado ou **Brasil inteiro**, opção de incluir atividade secundária e um máximo de leads (os mais recentes primeiro). A revisão mostra quantas empresas casam antes de importar. A importação usa a mesma fila (checkpoint a cada 100, retomada, pausa) e o `upsert` por `cnpj` + CNPJ, então repetir não duplica; “Não contatar” e correções manuais valem como sempre.

**O que entra no lead:** nome, endereço, bairro, cidade/UF/IBGE, telefone, e-mail, CNPJ, CNAE e data de abertura (`field_sources.source = "receita"`). Site, Instagram, nota e situação de funcionamento ficam **desconhecidos**. A data de abertura vira o fato `fato:abertura` para a IA (“empresa aberta em novembro de 2026, há 26 dias”), o que permite gerar a abordagem mesmo sem nota ou site.

**LGPD.** São dados públicos, mas telefone e e-mail de MEI costumam ser pessoais. A prospecção se apoia em legítimo interesse: identifique-se, ofereça a saída e use “Não contatar” para quem pedir. O CPF que aparece na razão social de MEI nunca é guardado.

## Configurar Supabase

1. Crie um projeto em supabase.com.
2. Aplique as migrations:
   - com a CLI: `supabase link --project-ref <ref>` e `supabase db push`; ou
   - cole `supabase/migrations/*.sql` no SQL Editor (em ordem).
   **Não** aplique `db/local/00_supabase_shim.sql` no Supabase (só serve ao PGlite).
3. Auth → Providers: habilite *Email*. Em URL Configuration, cadastre `https://SEU-DOMINIO/auth/callback` como Redirect URL.
4. Database → Connection string → **Transaction pooler** (porta 6543) → `DATABASE_URL`.
5. Project Settings → API → `NEXT_PUBLIC_SUPABASE_URL` e `NEXT_PUBLIC_SUPABASE_ANON_KEY`.
6. `SUPABASE_SERVICE_ROLE_KEY` **não é usada**. Rotinas internas (fila, bootstrap de conta) usam a conexão `DATABASE_URL` como dono das tabelas e sempre filtram `account_id` explicitamente.

Na primeira entrada, cada usuário ganha uma conta própria (`ensureAccount`).

## Configurar Google Places (e faturamento)

1. No Google Cloud: crie/escolha um projeto, **ative o faturamento**, habilite **Places API (New)**.
2. Crie uma chave de **servidor** restrita à Places API (New) (e, se possível, aos IPs de saída) → `GOOGLE_PLACES_API_KEY`.
3. Defina orçamentos e alertas no Cloud Billing e cotas por minuto na API (proteção além do teto do app).
4. **Antes de produção, leia os termos e políticas vigentes** (Google Maps Platform Terms, Service Specific Terms e políticas do Places API, incluindo armazenamento em cache, atribuições e exibição em mapas). Registre a conclusão e declare só os usos autorizados:
   ```
   PLACES_AUTHORIZED_USES=consulta,exibicao,retencao,score    # exemplo
   PLACES_RETENTION_CONTENT_DAYS=...                          # conforme a política aplicável
   ```
   O que **depende de autorização** e fica desligado por padrão: retenção de conteúdo, busca em lote (estado/Brasil), exportação, uso em score e envio à IA. Sem `consulta`+`retencao`, a descoberta por Places fica desabilitada e a interface explica o motivo; cadastro manual, CSV, score, pipeline e IA continuam funcionando.
5. Mapa: dados do Places só são exibidos em **Google Maps**. Para o mapa do painel, crie uma **chave separada** restrita à Maps JavaScript API e aos seus domínios → `NEXT_PUBLIC_GOOGLE_MAPS_BROWSER_KEY`. Sem ela, só leads que não vêm do Places aparecem na prévia esquemática.
6. Avaliações exibidas na ficha indicam a ordem (relevância) e a atribuição. Nada do payload do Places vai para logs, para a fila persistente (os `payload`s das unidades guardam só termo/região) ou para a Anthropic sem o uso `ia` autorizado.

## Configurar Anthropic

`ANTHROPIC_API_KEY` e, opcionalmente, `ANTHROPIC_MODEL` (padrão `claude-haiku-5-5` — confirme o ID vigente na documentação oficial em docs.claude.com). Ajuste `AI_ESTIMATED_COST_PER_CALL_USD` ao preço do modelo escolhido; ele só alimenta estimativas e tetos. O prompt fica em `prompts/abordagem.v1.md`; a versão (nome + hash) é salva em cada rascunho e entra na chave de reuso.

## Deploy na Vercel

1. Importe o repositório na Vercel (framework Next.js detectado).
2. Limite de upload: CSV/XLSX de até 5 MB. A Vercel recusa corpos de requisição acima de cerca de 4,5 MB em Functions, então arquivos entre 4,5 e 5 MB podem falhar em produção; nesse caso, divida a lista.
3. Configure as variáveis do `.env.example` (no mínimo `DATABASE_URL`, `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `CRON_SECRET`, `LOCAL_SESSION_SECRET` qualquer). **Não** defina `APP_MODE=local` — o app se recusa a rodar em modo local na Vercel.
4. Recursos exigidos:
   - **Vercel:** Functions Node.js com Fluid compute (duração padrão de 300 s cobre os lotes curtos; a rota do cron usa `maxDuration = 60`), **Cron Jobs** (1/dia no Hobby; frequente no Pro — ver decisão 3).
   - **Supabase:** Postgres + Auth (plano Free funciona para começar; o pooler em modo transação é obrigatório para serverless).
   - **Google Cloud:** projeto com faturamento ativo e Places API (New); Maps JavaScript API opcional.
   - **Anthropic:** conta com créditos de API.
5. Depois do deploy, entre, configure pesos em **Configurações** e teste uma descoberta por cidade com teto baixo.

---

## Privacidade e LGPD (resumo operacional)

Os leads são empresas, mas telefones, nomes de sócios em razões sociais, avaliações com nomes de autores e perfis podem ser **dados pessoais** — dado publicamente acessível continua sujeito à LGPD.

- **Finalidade:** prospecção comercial B2B de serviços de presença digital.
- **Base legal aplicável:** em geral, **legítimo interesse** (art. 7º, IX) para contato B2B, com teste de balanceamento documentado (LIA) e respeito às expectativas do titular. Valide com assessoria jurídica.
- **Minimização:** só campos necessários; avaliações limitadas a 5 evidências; nada de payloads de provedores em logs; IA recebe somente fatos autorizados.
- **Retenção:** dados do Places conforme política por campo (acima); dados próprios enquanto houver relação comercial ou interesse legítimo — defina um prazo (ex.: 12 meses sem interação) e execute limpeza periódica.
- **Exclusão:** “Excluir lead definitivamente” (na ficha) remove em cascata histórico, evidências e versões. Para eliminar o registro de oposição também, remova antes a marcação “Não contatar” (o registro existe justamente para honrar a oposição). Excluir a linha de `accounts` no banco remove todos os dados da conta em cascata.
- **Oposição:** “Não contatar” bloqueia abordagens, lotes e reimportações (registro persistente). O resultado “Pediu para não ser contatado” aplica a marcação automaticamente.
- **Segurança:** RLS em todas as tabelas, sessão e escopo verificados em ações, rotas, jobs, exportação e histórico; chaves privadas só no servidor; proteção SSRF na leitura de sites; cabeçalhos de segurança; limites por conta.

## Segurança — detalhes

- Leitura de sites (busca de Instagram): só HTTP/HTTPS, portas 80/443, sem credenciais na URL, bloqueio de IPs privados/loopback/link-local/CGNAT/multicast/ULA e IPv4 mapeado, validação a **cada redirecionamento**, timeout de 5 s, limite de 512 KB. Resta a janela teórica de *DNS rebinding* entre a checagem e a conexão; para eliminá-la, use um proxy de saída com allowlist.
- Limites por conta (`LIMIT_*`): descobertas/dia, gerações/dia, exportações/hora, enriquecimentos/dia — contador atômico no banco.
- Logs: só mensagens operacionais (IDs de job/unidade, status HTTP), sem dados pessoais nem payloads.

---

## O que foi testado

`tests/` (117 testes) cobre:

- Importar CSV, revisar duplicatas (mesclar/ignorar/nova unidade), preservar unidades de uma rede, zeros à esquerda, acentos e telefones.
- Importar .xlsx: gerado no teste com exceljs; cabeçalho, zero à esquerda em código, telefone, nota decimal (`4,6`), célula vazia, fórmula (valor calculado), acentos; arquivo inválido ou com formato não suportado recusado; fluxo completo até `commitImport`; proteção contra "zip bomb" e planilhas grandes demais.
- Score: desconhecido ≠ ausência verificada; fechado permanentemente = 0 e oculto; máximo 80; exclusividades; pesos editáveis com validação; máximo 0 → 0.
- Pipeline, resultado e follow-up.
- Isolamento entre duas contas **pela aplicação e pelo banco** (leads, histórico, jobs, unidades, importações, versões, evidências, chamadas, contadores, registro DNC, exportação; contexto forjado; `anon`).
- Fila: retomar job interrompido sem duplicar; 40 reservas concorrentes não passam do teto; pausa no teto e retomada após ampliar com confirmação; backoff/`Retry-After`; chamadas incertas contadas; cancelar preserva resultados; lote só com quentes elegíveis.
- IA: canal respeitado, evidências disponíveis, IDs inexistentes rejeitados, dados insuficientes sem chamada ao modelo, conteúdo externo isolado, campos sem permissão fora do prompt.
- Contato: abrir WhatsApp não registra envio nem muda etapa; confirmação salva a versão exata; “Não contatar” bloqueia e sobrevive a reimportação e atualização do provedor.
- Exportação CSV/XLSX segue o filtro e as permissões; neutraliza fórmulas.
- Retenção por campo do Places; SSRF.
- CNPJ: zips fictícios no layout da Receita (`tests/fixtures/make_cnpj_fixture.py`, ISO-8859-1): CSV com aspas, só ativas na janela, nome sem CPF, CNAE secundário, município IBGE; WebDAV simulado (PROPFIND), download retomado por `Range` e após queda; atualização que apaga .zip e o mês anterior; primeira base nunca baixa sozinha; no banco: prévia, importação gratuita, fato de abertura liberando a IA, Brasil inteiro com limite e fatias, reimportação sem duplicar com “Não contatar”, isolamento entre contas.
- Overture: leitura de um GeoParquet fictício com o esquema do Overture (gerado por `tests/fixtures/make_overture_fixture.py`), seleção de grupos de linhas pelas estatísticas de `bbox`, polígono com buraco, filtro por termo/confiança/situação, catálogo STAC simulado, recusa de resposta não parcial; no banco: job gratuito sem chamadas pagas, reexecução sem duplicar, correção manual e “Não contatar” preservados, checkpoint e retomada, pausa, retentativa e falha definitiva, isolamento entre contas.

`scripts/e2e-local.mjs` percorre a jornada inteira em Chrome real no modo local (capturas em `e2e-shots/`).
