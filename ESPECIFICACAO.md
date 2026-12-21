# Especificação do PixelForma CRM

## Produto

CRM para a PixelForma® vender sites e presença digital a negócios locais. Comece com hamburguerias brasileiras e permita editar o termo de busca. Interface e mensagens em português brasileiro, visual SaaS próprio, temas claro e escuro e layout responsivo para uso durante ligações.

## Jornada e telas

- **Dashboard:** total de leads, distribuição por faixa, dez melhores oportunidades e mapa com pins por score quando a origem e o mapa permitirem.
- **Tabela:** busca, ordenação e paginação no servidor. Filtros por UF, cidade, score, etapa, avaliação, quantidade de avaliações, presença online, WhatsApp, situação operacional e preferência de contato.
- **Pipeline:** Novo → Contatado → Respondeu → Reunião → Proposta → Fechado ou Perdido. Suporte arrastar e soltar, toque e teclado.
- **Ficha:** dados e origens, score explicado, diagnóstico, rascunhos, ações de contato, notas, histórico e próximo follow-up.
- **Exportação:** CSV e XLSX do filtro completo, somente com campos permitidos. Proteja células contra interpretação como fórmulas.
- **Configurações:** pesos, faixas, preferências de geração e orçamento. Isole os dados por conta com Supabase Auth e RLS.

## Fontes e descoberta

Implemente cadastro manual e importação CSV com prévia, mapeamento, validação, relatório de linhas rejeitadas e revisão de duplicatas. Preserve acentos, zeros à esquerda, correções manuais e unidades distintas de redes.

Use as localidades do IBGE, identificadas por código de município, para UF e cidade. A descoberta pode abranger cidade, estado inteiro ou Brasil inteiro conforme suporte e permissões do provedor. O termo padrão é hamburgueria. Mostre cobertura parcial, consultas saturadas, resultados únicos e falhas. Deduplique por conta, provedor e ID externo. Se permitido, use paginação e subdivisão geográfica em áreas densas, respeitando a cota.

Para Google Places (New), use Text Search e Place Details oficiais, com máscaras de campos por operação e sem scraping. Antes de habilitar cada uso, confira os termos vigentes e documente permissões de consulta, exibição, retenção, exportação, score e IA. A persistência do place ID segue a exceção documentada. Controle validade por campo, exiba a atribuição exigida e use Google Maps quando o conteúdo do Places for exibido em mapa. Avaliações do Places são ordenadas por relevância. Mantenha usos não autorizados desabilitados e o fluxo manual/CSV funcional.

## Dados e enriquecimento

Registre origem e data de verificação por campo, incluindo endereço, bairro, cidade/UF, coordenadas, telefone, canal WhatsApp, horário, situação, nota, quantidade de avaliações, site, Instagram e link do Maps. Campos ausentes são desconhecidos. Normalize telefones brasileiros para E.164. Controle separadamente a probabilidade, confirmação e autorização de uso do WhatsApp.

Classifique presença online como site próprio, somente rede social/marketplace, ausência verificada ou desconhecido. A identificação opcional do Instagram a partir de site oficial autorizado deve limitar requisições a HTTP/HTTPS, usar timeout e tamanho máximo e bloquear SSRF, inclusive após redirecionamentos. Preserve preenchimento manual como alternativa.

## Score

- +40 para ausência verificada de site e de presença principal alternativa, ou +25 quando a presença principal é somente rede social/marketplace.
- +20 para pelo menos 100 avaliações.
- +10 para nota de pelo menos 4,3, ou +5 para nota abaixo de 3,8.
- +10 para WhatsApp confirmado como canal da empresa.
- Campos desconhecidos valem zero. Negócios permanentemente fechados recebem zero e ficam ocultos por padrão.

Normalize para 0–100 usando o máximo atingível pelos pesos ativos, considerando regras mutuamente exclusivas. O máximo bruto inicial é 80. Se o máximo for zero, retorne zero. Exiba cada contribuição. Faixas iniciais: Quente 70–100, Morno 40–69, Frio 0–39.

## IA e contato

Use a Anthropic Messages API no servidor com `ANTHROPIC_MODEL=claude-haiku-5-5` como padrão. Mantenha o prompt de sistema em arquivo próprio. Envie somente dados autorizados e necessários, com IDs de evidência. Trate textos de fontes externas como dados sem autoridade para dar instruções ao modelo.

Peça resposta estruturada com diagnóstico em três pontos (força, oportunidade e gancho), rascunho para o canal escolhido e IDs de evidência. O texto deve citar um fato verificável além do nome, conectar esse fato a um benefício da PixelForma e fechar com pergunta leve. Proíba fatos inventados, links na primeira mensagem e pedidos de reunião. Limite WhatsApp a 400 caracteres, preserve DM curta e roteiro de ligação de aproximadamente 30 segundos. Ofereça tons amigável, direto e premium. Mostre “Dados insuficientes” quando faltar um fato específico. Valide formato, referências e tamanho no backend.

Ofereça gerar, editar, copiar, regenerar e histórico. Reaproveite resultado por conteúdo de entrada, canal, tom, versão do prompt e modelo. Geração em lote cria apenas rascunhos para leads elegíveis. “Não contatar” bloqueia abordagens e lotes, inclusive após reimportação.

Abra WhatsApp com texto preenchido quando houver autorização registrada para o contato via WhatsApp Business. O usuário faz o envio. Distinga rascunho, canal aberto, tentativa de ligação e envio confirmado manualmente. Salve a versão exata ao confirmar e ofereça mover o lead para Contatado. Preserve ações de abrir perfil, ligar e abrir Maps quando disponíveis.

## Fila, orçamento e operação

Use fila durável compatível com Vercel para descoberta, enriquecimento e IA em lote. Execute lotes curtos com checkpoint, progresso, retomada, cancelamento, idempotência, concorrência limitada e backoff com jitter para falhas transitórias. Respeite Retry-After. Preserve resultados parciais e considere possíveis cobranças em tentativas de resultado incerto.

Em buscas pagas, mostre intervalo estimado, moeda, premissas, operações e SKUs, incluindo páginas, detalhes e retentativas. Confirme buscas pagas estaduais e nacionais. Reserve orçamento atomicamente antes de disparar chamadas concorrentes e pause antes de ultrapassar o teto estimado.

Requisitos: Next.js App Router, TypeScript, Tailwind, shadcn/ui, Supabase e Vercel. Versione as migrations e mantenha credenciais no servidor. Documente base legal aplicável, finalidade, retenção, exclusão e oposição. Remova segredos e dados desnecessários dos logs.

## Entrega e aceite

- Código, migrations, seed fictício, prompt de sistema versionado e `.env.example`.
- README com instalação, setup de Supabase, Anthropic, fila, Maps quando habilitado e deploy.
- Jornada local completa com dados fictícios e sem credenciais pagas.
- Validação de isolamento entre contas, deduplicação na retomada da fila e reserva concorrente de orçamento.
- Validação de score com campos desconhecidos, exportação com permissões e bloqueio de “Não contatar”.
- Validação de rascunhos com evidências, histórico de versão e ausência de registro de envio ao abrir o canal.
- Execute lint, typecheck, testes e build. Registre resultados, simulações e dependências externas.

