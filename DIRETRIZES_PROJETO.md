# Diretrizes Técnicas e Regras de Negócio — Pareador & Auditor de Carga (NF + Boleto)

> **Regra Zero:** Toda alteração de código deve obedecer rigorosamente às regras fiscais, padrões de layout de PDF e diretrizes de segurança descritos neste arquivo. Nunca substituir dados reais extraídos dos PDFs por dados fictícios (mock) após a implementação.

## 1. Arquitetura e Segurança (Compliance, Anti-Bot & LGPD)
- **Processamento 100% Local (Client-Side):** Todo o parsing de texto (`pdfjs-dist`) e manipulação/mesclagem de páginas (`pdf-lib`) ocorre exclusivamente na memória do navegador do usuário, com modal discreto de transparência (**Privacidade & Segurança Local (LGPD)**) acessível no rodapé.
- **Zero Backend Externo / Zero Banco de Dados:** Não enviar PDFs, CNPJs, chaves de acesso, valores ou nomes de clientes para APIs externas, servidores ou bancos em nuvem.
- **Bloqueio de Bots, Scrapers e Indexação (`public/robots.txt` + `index.html`):** `public/robots.txt` bloqueia `User-agent: *` e crawlers de IA (`GPTBot`, `ChatGPT-User`, `CCBot`, `Google-Extended`, `anthropic-ai`, `ClaudeBot`, `Bytespider`, `PerplexityBot`), reforçado pelas meta tags `noindex, nofollow, noarchive`.
- **Cabeçalhos HTTP de Produção (`vercel.json`):** Aplicação obrigatória em todas as rotas (`/(.*)`) de `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy: camera=(), microphone=(), geolocation=()`, `X-Robots-Tag: noindex, nofollow, noarchive`, `Strict-Transport-Security` (HSTS preload) e `Content-Security-Policy` restritiva (`connect-src 'self' blob:`, `worker-src 'self' blob:`, `frame-ancestors 'none'`).
- **Validação Binária & Sem Limite Artificial de Lote/Tamanho:** Antes de qualquer leitura no `pdfjs-dist`, validar exclusivamente a assinatura binária **Magic Number** (`%PDF-`, bytes `0x25 0x50 0x44 0x46 0x2D`) no início do `ArrayBuffer` — **sem restrição artificial de quantidade de arquivos, quantidade de páginas ou tamanho em MB**, suportando cargas grandes (50+ NFs e 50+ boletos separados). Proteger ações críticas (**Processar e Auditar Carga** e botões de exportação) com **cooldown de 2 segundos**, bloqueio durante carregamento, feedback progressivo responsivo (`setTimeout(..., 0)` entre arquivos/páginas) e campo **honeypot** invisível para automações.
- **Gestão de Memória para Lotes Grandes:** Na leitura com `pdfjs-dist`, liberar imediatamente cada página/documento ao finalizar a extração (`page.cleanup()`, `pdf.cleanup(false)` e `loadingTask.destroy()`). Na montagem final com `pdf-lib`, reutilizar um cache `Map<string, PDFDocument>` para decodificar cada arquivo de origem uma única vez durante o `copyPages`.
- **PWA Desktop & Operação 100% Offline (`public/manifest.webmanifest` + `public/sw.js`):**
  - Manifesto web com `name: "Pareador & Auditor de Carga — Expedição"`, `short_name: "Auditor Carga"`, `display: "standalone"`, `background_color: "#f8fafc"`, `theme_color: "#1e293b"` e ícones locais em `public/icons/` (`192x192`, `512x512` `any` e `maskable`, mais `apple-touch-icon.png` e `icon.svg`).
  - Service Worker (`public/sw.js`) com precache automático no build de todos os assets estáticos locais (incluindo `index.html`, chunks JS/CSS e o worker local do `pdfjs-dist` sem dependência de CDN externa), utilizando *Cache-First* para bundles/ícones e *Stale-While-Revalidate* para navegação.
  - Cabeçalho `Cache-Control: no-cache` para `/sw.js` e `/manifest.webmanifest` no `vercel.json`, e botão discreto **"Instalar no PC"** no cabeçalho via `beforeinstallprompt` (ocultado automaticamente após a instalação).
- **Preservação de UI:** Manter fielmente o layout executivo claro (Off-White `#F8FAFC` + Navy `#0F172A` + cards brancos) importado do Google Stitch, com fluxo guiado em 3 passos (`Entrada -> Auditoria -> Exportação`).
- **Integridade Absoluta dos PDFs Originais (Não Alterar Conteúdo):**
  - Nunca recriar, renderizar em `<canvas>`, converter em imagem ou reescrever o conteúdo das páginas das Notas Fiscais ou dos Boletos.
  - Utilizar `pdfjs-dist` **exclusivamente em modo somente-leitura** para extrair os metadados de indexação (`NF`, `Pedido`, `CNPJ`, `CFOP`, `Vencimento` e `Valor`).
  - Na montagem do PDF final com `pdf-lib`, utilizar obrigatoriamente `pdfDoc.copyPages(sourcePdf, [pageIndex])` para clonar binariamente cada página original intacta — preservando 100% dos vetores, fontes, códigos de barras, QR Codes PIX e layout fiscal exatamente como foram enviados, alterando apenas a ordem sequencial das páginas e inserindo a Folha de Rosto de auditoria na Página 1.
- **Arquitetura Modular (`bulletproof-react`) e Blindagem de Tipos:**
  - `src/lib/pdf/pdfParser.ts`: leitura e extração isolada somente-leitura via `pdfjs-dist` (DANFEs e boletos).
  - `src/lib/pdf/pdfExporter.ts`: geração isolada do PDF consolidado via `pdf-lib` (Folha de Rosto, Página 2 de Cobertura `0301` e clonagem binária via `copyPages`).
  - `src/lib/schemas.ts`: validação em tempo de execução com **`zod`** para cada registro de DANFE, produto, duplicata e boleto (com padrões seguros contra campos ausentes ou `NaN`).
  - `src/lib/formatters.ts` e `src/lib/utils.ts`: formatadores brasileiros blindados contra `NaN`/`Infinity` e utilitário `cn()`.
  - `src/features/audit/`: tipos de domínio (`types.ts`, espelho fiscal `COMPANY_CONFIG`) e motor isolado de regras fiscais, tabela de CFOPs, exceção Supermercados BH, pareamento e somatória `0301` (`auditEngine.ts`).
  - `src/components/ui/`: primitivos reutilizáveis no padrão **`shadcn/ui`** (`Badge`, `Button`, `Card`, `Input`, `Table`) combinados com ícones `lucide-react`.
  - `src/components/AuditTableSection.tsx`: tabela de conferência construída com **`@tanstack/react-table`**, busca rápida por Pedido/NF/Cliente/CNPJ e filtros rápidos (`Todas`, `Com Boleto`, `Sem Boleto / Isento`, `Conferir Sem Boleto`, `Empresa 0301`, `Divergências`).

## 2. Cadastro Oficial das Empresas Emitentes (Espelho Fiscal) e Regra de Cópia para Cobertura
O sistema opera com duas empresas do grupo (padrão TOTVS), identificadas **exclusivamente pelo CNPJ do Emitente** extraído da DANFE (e/ou pelo card de upload em que o PDF foi enviado), nunca pelo prefixo do número do pedido. O campo `/Num.Pedido:` nos Dados Adicionais aceita qualquer sequência numérica (`/Num\.Pedido:\s*(\d+)/i`, padrão `xxxxxx`):

1. **Empresa 0202**
   - **Razão Social:** `UNIAO BOSCATTI PARTICIPACAO E ADMINISTRACAO S/A`
   - **CNPJ:** `08.683.964/0002-74` (normalizado: `08683964000274`)
   - **Inscrição Estadual:** `0019583930008`
   - **Endereço:** `RODOVIA BR 381 - KM 520 N9301, SN - GROTA DE MESSIAS - IGARAPE/MG - CEP: 32517-899`
   - **Telefone:** `(31) 3363-4611` | **CRT:** `3 - REGIME NORMAL`
   - **Padrão do Pedido:** Qualquer número após `/Num.Pedido:` (Regex: `/Num\.Pedido:\s*(\d+)/i`)
   - **Regra Operacional:** Fluxo padrão de expedição (não exige cópia de cobertura).

2. **Empresa 0301**
   - **Razão Social:** `DISTRIBUIDORA IGARAPE LTDA`
   - **CNPJ:** `33.240.107/0001-66` (normalizado: `33240107000166`)
   - **Inscrição Estadual:** `0034155770032`
   - **Endereço:** `RODOVIA BR 381 KM520 N9301, SN - Complemento: KM462 GALPA001 - GROTA DAS MESSIAS - IGARAPE/MG - CEP: 32517-899`
   - **Telefone:** `(31) 3363-4611` | **CRT:** `3 - REGIME NORMAL`
   - **Padrão do Pedido:** Qualquer número após `/Num.Pedido:` (Regex: `/Num\.Pedido:\s*(\d+)/i`)
   - **Detecção Redundante em 3 Camadas (basta 1 verdadeira para `empresa = '0301'` e `requerCobertura = true`):**
     1. **Card de Upload (Prioridade Máxima):** Todo PDF enviado no Card 2 (*Notas Fiscais — Empresa 0301*).
     2. **CNPJ / Razão Social:** CNPJ normalizado `33240107000166` ou texto `DISTRIBUIDORA IGARAPE` no cabeçalho/emitente da DANFE (mesmo se enviada no Card 1).
     3. **Chave de Acesso NF-e (44 dígitos):** CNPJ embutido em `chave.slice(6, 20) === '33240107000166'`.
   - **Regra Obrigatória (Cópia para Cobertura e Somatória de Itens):** Todo pedido/nota identificado como Empresa `0301` (`requerCobertura = true`) DEVE aparecer no filtro **"Cobertura 0301 (X)"**, exibir o selo âmbar **"0301 • Cópia Cobertura"**, ler os itens de `DADOS DOS PRODUTOS / SERVIÇOS` agrupando **Água 20 Litros (`020700003`)**, **Garrafão Vasilhame PP (`020100010`)** e eventuais **Outros Itens**, alimentar o banner amarelo na tela (`Água 20L: XXX UN | Vasilhame PP: XXX UN`) e o bloco na Folha de Rosto instruindo: *"Tirar cópia física dos pedidos [lista exata dos pedidos extraídos] e arquivar na pasta de cobertura"*.

## 3. Regras de Leitura das Notas Fiscais (DANFE TOTVS)
- **Suporte Universal a Múltiplos Arquivos PDF (`multiple`):** Todos os cards de upload (Notas Fiscais Empresa `0202`, Notas Fiscais Empresa `0301` e Boletos Consolidados) aceitam múltiplos arquivos PDF simultaneamente (via seleção múltipla e Drag & Drop), acumulando arquivos em sequência sem duplicar arquivos com mesmo nome e tamanho.
- **Rastreamento por Arquivo de Origem (`fileIndex` + `pageIndex`):** Nos cards de Notas Fiscais (`0202` e `0301`), percorrer todos os arquivos na ordem recebida e todas as suas páginas, armazenando em cada folha de NF a referência exata do arquivo PDF de origem (`sourceFileId`) e o índice da página (`pageIndex`) para clonagem binária via `pdf-lib` (`copyPages`).
- **Agrupamento Multi-Página:** Notas fiscais frequentemente possuem `FOLHA 01/02` e `FOLHA 02/02` (ou mais). Agrupar todas as folhas sequenciais que compartilham o mesmo **Número da NF** (`Ν. 000375360`) e **Chave de Acesso** em um único registro lógico de NF, inclusive quando houver múltiplos PDFs no mesmo card. Os boletos pareados devem ser inseridos **sempre após a última folha** da respectiva NF.
- **Campos Extraídos por NF:**
  - Número da NF (9 dígitos, normalizar para comparação sem zeros à esquerda, mantendo o formato original para exibição).
  - CNPJ Emitente e Destinatário (normalizar apenas dígitos para cruzamento).
  - Razão Social do Destinatário, Valor Total da Nota, Peso Bruto Total (kg), Quantidade de Volumes, Parcelas declaradas em `FATURA/DUPLICATAS` (`001 | DD/MM/AAAA | VALOR`), Código `CFOP` e texto da `NATUREZA DA OPERAÇÃO`.
  - Número do Pedido (`/Num.Pedido: XXXXXX`) presente nas Informações Complementares.

## 4. Auditoria de CFOP x Natureza da Operação e Condição de Pagamento
Reconhecer como **operações padrão válidas da empresa (isentas de boleto quando sem duplicata e NUNCA gerando divergência)**:
- **Vendas:** `5401` (Venda c/ ST), `5405` (Revenda Substituído), `5101` (Venda Produção Estab.), `5102` (Venda Merc. Terceiros / Garrafão Vasilhame PP).
- **Bonificação e Amostra:** `5910`, `6910` (`Bonificação (Isento)`), `5911`, `6911` (`Amostra Grátis (Isento)`).
- **Troca, Comodato e Outras Remessas:** `5949`, `6949` (`Troca / Remessa (Isento)`), `1105`, `5908`, `5909` (`Comodato (Isento)`).
- **CFOPs Futuros / Não Mapeados com `FATURA/DUPLICATAS` vazio:** Nunca bloquear como erro vermelho; classificar de forma neutra (`Sem Boleto`).
- **Divergência / Painel Vermelho:** Exibido **exclusivamente** quando houver inconsistência real grave de conferência (ex.: falha ao ler o PDF, boleto enviado sem NF correspondente, divergência cadastral de CNPJ/CPF entre NF e boleto ou divergência de valor).

Classificação definitiva da condição de pagamento na leitura da DANFE (Regra TOTVS):
1. **Caso 1 — Bonificação / Amostra Grátis (`CFOP 5910`, `6910`, `5911`, `6911`):**
   - Classificar como **`Bonificação (Isento)`** (`5910`/`6910`) ou **`Amostra Grátis (Isento)`** (`5911`/`6911`). Não exige boleto e não gera alerta.
2. **Caso 2 — Quadro `FATURA/DUPLICATAS` Vazio:**
   - Em `5949` / `6949`: **`Troca / Remessa (Isento)`** (selo neutro).
   - Em `1105` / `5908` / `5909`: **`Comodato (Isento)`** (selo neutro).
   - Em `5401`, `5405`, `5101`, `5102` (ou qualquer outro CFOP futuro sem duplicatas): **`Sem Boleto`** (selo neutro), **NUNCA** gerando erro ou item no Índice de Divergências.
3. **Caso 3 — Venda À Vista / Pagamento na Entrega (Prazo `<= 1 dia` em `FATURA/DUPLICATAS`):**
   - Vendas na condição `000 - A VISTA` (ou dinheiro/PIX na entrega do dia seguinte) preenchem `FATURA/DUPLICATAS` com vencimento **no mesmo dia da emissão (D+0)** ou **no dia seguinte (D+1)**. Classificar como **`Sem Boleto (À Vista / Entrega D+1)`** com selo neutro, **NÃO** exigir boleto e **NÃO** incluir no Índice de Divergências.
4. **Caso 4 — Parcela a Prazo (`>= 2 dias` em `FATURA/DUPLICATAS`):**
   - **Exceção Rede Supermercados BH (exclusivamente pelo nome — todas as lojas/CNPJs):** Destinatário (ou Pagador no boleto) contendo `SUPERMERCADOS BH`, `SUPERMERCADO BH` ou `BH SUPERMERCADO` (insensível a maiúsculas/acentos) é classificado como **`OK • Boleto Dispensado (Rede BH)`**. A NF permanece na carga, nos totais e na regra de **Cópia para Cobertura da Empresa `0301` (`DISTRIBUIDORA IGARAPE`)**, não anexa boleto na impressão e não gera aviso; boletos da Rede BH também são ignorados sem aparecer como `"Boleto sem NF vinculada"`.
   - **Demais clientes com boleto encontrado:** Parear normalmente com status **`Pareado (Boleto Anexo)`**.
   - **Demais clientes sem boleto correspondente:** Classificar como **`Sem Boleto Anexo (Conferir: Depósito/Cheque ou Boleto Faltante)`** com selo visual âmbar/amarelo suave (aviso de conferência, **NÃO** erro vermelho bloqueante nem item no Índice de Divergências).
5. **Interface Executiva de Leitura Rápida (3 Segundos):**
   - **Card `Cobertura Empresa 0301 (Distribuidora Igarapé)`** em azul suave com dois indicadores grandes lado a lado (`Água 20L: XXX UN` e `Vasilhame PP: XXX UN`) e subtexto único: *"Folha de somatória pronta na Página 2 do PDF consolidado."*
   - **Painel `Conferir Pagamento a Prazo (Sem Boleto Anexo)`** em âmbar suave, subtexto *"Confirmar se é Depósito/Cheque ou se faltou baixar o boleto:"*, com lista limpa de 1 item por linha: `Pedido XXXXX (NF XXXXXXXX) — NOME DO CLIENTE — Venc. DD/MM/AAAA • R$ X.XXX,XX`.
   - **Painel Vermelho:** Reservado exclusivamente a erros reais de conferência (ex.: boleto enviado sem nota correspondente, falha de leitura ou divergência de CNPJ/valor).

## 5. Regras de Leitura e Pareamento dos Boletos (Banco do Brasil / TOTVS)
- **Suporte a Múltiplos Arquivos PDF Simultâneos:** O Card 3 ("Boletos da Carga") aceita 1 ou múltiplos arquivos PDF simultaneamente (via seleção múltipla e Drag & Drop), acumulando novos arquivos enviados sem duplicar arquivos com mesmo nome e tamanho.
- **Pool Unificado de Páginas (`fileIndex` + `pageIndex`):** O leitor itera por todos os arquivos PDF de boletos carregados e processa cada arquivo página por página, armazenando em cada boleto a referência exata do arquivo de origem (`sourceFileId`) e o índice da página (`sourcePageIndex`).
- **1 Página A4 = 1 Único Boleto:** O layout do boleto contém duas vias na mesma folha (*Recibo do Pagador* na metade superior e *Ficha de Compensação* na metade inferior). O parser DEVE extrair apenas a primeira ocorrência de cada página para não duplicar títulos.
- **Campos Extraídos por Boleto:**
  - `Núm. do documento`: Sequências de **5 a 9 dígitos** (ex.: `000375361`, `000375361/1`, `000375361/01`, `000375361-1`), ignorando obrigatoriamente datas (`DD/MM/YYYY`) e anos (`2025`, `2026`, `2027`) para nunca confundir com a `Data do documento`.
  - **Fallback Seguro de Pareamento Tabular:** Caso a posição do rótulo `Núm. do documento` esteja embaralhada no PDF, localizar no texto da página do boleto o número de 5 a 9 dígitos correspondente ao `numeroNF` das notas carregadas que tenha o mesmo **CNPJ Beneficiário + CPF/CNPJ Pagador** (normalizados apenas dígitos).
  - `Beneficiário CNPJ`: Para distinguir `0202` (`08683964000274`) de `0301` (`33240107000166`).
  - `Pagador CPF/CNPJ`: Apenas dígitos (suportando com ou sem máscara de pontuação, ex.: `04641376016059`).
  - `Data de Vencimento` (`DD/MM/AAAA`) e `(=) Valor do Documento`.
- **Ordenação Cronológica de Parcelas (`1 NF -> N Boletos`):** Quando uma NF possuir 2 ou 3 boletos, vinculá-los todos à NF e ordená-los rigorosamente pela **Data de Vencimento** (mais próxima primeiro), usando o sufixo da parcela (`1/3`, `2/3`, `3/3`) como desempate.
- **Validação de Espelho Cadastral e Financeira:**
  - Validar obrigatoriamente se o **CNPJ do Beneficiário** (`08.683.964/0002-74` ou `33.240.107/0001-66`) e o **CPF/CNPJ do Pagador/Destinatário** são idênticos entre a DANFE e o Boleto. Qualquer divergência cadastral deve ser sinalizada no **Índice de Divergências**.
  - Somar os valores dos boletos vinculados e comparar com o **Valor Total da NF** (tolerância de R$ 0,02). Divergências de soma, vendas (`5401`/`5405`) sem boleto ou boletos sobrando sem NF devem ir para o **Índice de Divergências**.
- **Clonagem Binária por Arquivo de Origem:** Na exportação (pacote completo ou apenas boletos reordenados), cada arquivo PDF de boleto necessário é aberto via `pdf-lib` e tem apenas a página exata (`sourcePageIndex`) clonada via `copyPages` sem alterar nada do conteúdo original.

## 6. Estrutura Obrigatória do PDF Final Gerado
Ao clicar em exportar o PDF completo, gerar um único arquivo com:
1. **Página 1 — Folha de Rosto / Relatório Executivo de Auditoria (fiel ao visual limpo do app):**
   - Cabeçalho com data/hora, espelho fiscal oficial completo (Razão Social, CNPJ, Inscrição Estadual, Endereço, Telefone e CRT) das empresas emitentes presentes na carga, e cards de KPI (`Total de Notas`, `Boletos Casados`, `Peso Bruto / Vol.` com ajuste dinâmico de fonte para **nunca truncar valores monetários em `R$`** e `Divergências`).
   - **Card de Resumo da Empresa 0301 (azul suave):** Título `COBERTURA EMPRESA 0301 (DISTRIBUIDORA IGARAPE LTDA)`, indicadores em destaque lado a lado (`Água 20L: XXX UN  |  Vasilhame PP: XXX UN`), resumo opcional de outros itens e legenda em 1 linha: *"Detalhamento completo e somatória na Página 2 deste PDF."*
   - **Card "Conferência de Pagamento a Prazo (Sem Boleto Anexo)" (âmbar suave):** Subtexto *"Confirmar se é Depósito/Cheque ou se faltou baixar o boleto:"* e **lista limpa de 1 nota por linha** (`• Pedido XXXXX (NF XXXXXXXX) — NOME DO CLIENTE — Venc. DD/MM/AAAA - R$ X.XXX,XX`), com quebra automática de altura e paginação quando necessário.
   - **Índice de Divergências / Erros ou Faixa Verde de Status:** Garantia de margem inferior mínima (`safeBottomY`) com quebra automática de página para que a faixa *"Nenhuma divergência encontrada - Carga 100% conferida"* ou o índice de erros nunca fiquem cortados na borda inferior do PDF.
   - **Resumo Ordenado da Rota:** Checklist sequencial de conferência rápida (com quebra segura antes das linhas de assinatura).
2. **Página 2 — Resumo para Cobertura Fiscal — Empresa 0301 (Condicional):**
   - Gerada **exclusivamente** quando a carga contiver 1 ou mais notas fiscais da Empresa `0301` (`DISTRIBUIDORA IGARAPE LTDA`), logo após a Folha de Rosto.
   - **Bloco 1 (Cards em Destaque em azul suave):** `TOTAL ÁGUA 20 LITROS (020700003): XXX UN` e `TOTAL GARRAFÃO VASILHAME PP (020100010): XXX UN` com valores totais em R$, mais quadro extra caso existam outros produtos nas notas da `0301`.
   - **Bloco 2 (Tabela Detalhada):** Colunas `NF-e | Pedido | Cliente / Loja | Produto | Qtd | Valor (R$)`, deixando **respiro vertical em branco de `18pt`** após a última linha da tabela antes do quadro **`TOTAL GERAL EMPRESA 0301 (COBERTURA)`** (com quebra automática de página caso não caiba na folha atual).
3. **Páginas Seguintes — Pacote Intercalado na Ordem Exata da Rota (Clonagem Binária via `copyPages`):**
   - Sequência: Notas da Empresa `0202` na ordem original (seguidas de todas as notas da Empresa `0301`, caso enviadas).
   - Para cada NF: `Todas as folhas originais da NF (01/02, 02/02...)` → `Boleto(s) original(is) vinculado(s) ordenados por vencimento` → próxima NF.
