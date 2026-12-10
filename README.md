# Coprelito: bot de vendas da Coprel Telecom

Bot de vendas para PF e PJ com todos os planos publicados em copreltelecom.com.br (internet, TV, móvel e fixo). O fluxo coleta o endereço, simula a viabilidade, recomenda o plano, oferece adicionais, cadastra o cliente, agenda a instalação e gera o protocolo. No PJ, o bot qualifica a empresa e gera um lead para o consultor.

## Como rodar

```powershell
npm install
npm start
```

Depois abra http://localhost:3000. Para rodar os testes, use `npm test`.

## Endereços para demonstração (viabilidade simulada)

| CEP | Número | Zona | Resultado |
|---|---|---|---|
| 99010-100 (Passo Fundo) | 120 | urbana | Fibra até 1 Giga |
| 99010-100 | 127 (final 7) | urbana | Fibra até 600 Mega |
| 99025-000 | 33 (final 3) | urbana | Fibra até 400 Mega |
| 98200-000 (Ibirubá) | par | rural | Fibra rural até 400 Mega |
| 98200-000 | ímpar | rural | Sem fibra: oferece satélite |
| 01310-100 (outra cidade) | qualquer | qualquer | Fora da área: lista de espera |

Em qualquer etapa, o cliente pode digitar *menu* ou *voltar*. O **atendente humano nunca é oferecido** pelo bot: só abre quando o cliente pede por texto ("atendente", "quero falar com uma pessoa", "atendimento humano"…).

## Estrutura

- `public/`: chat web com a identidade Coprel Telecom (site estático no Azure).
- `public/staticwebapp.config.json`: configuração do Azure Static Web Apps (Node 20, cabeçalhos de segurança).
- `api/`: Azure Functions (`/api/session`, `/api/message`, `/api/health`).
  - `api/src/functions/bot.js`: as funções HTTP.
  - `api/lib/handler.js`: lógica das rotas, a mesma no Azure e no servidor local.
  - `api/lib/engine/flow.js`: máquina de estados do fluxo. É independente de canal.
  - `api/lib/engine/session.js`: estado da conversa **criptografado (AES-256-GCM)** que vai e volta com o navegador. Assim o servidor não guarda nada e qualquer instância continua a conversa.
  - `api/lib/engine/messages.js`: tipos de mensagem e tempo de "digitando…".
  - `api/lib/data/planos.json`: catálogo extraído do site em 09/12/2026.
  - `api/lib/services/viabilidade.js`: **mock** da consulta de viabilidade. Trocar pela chamada real ao MK (requisitos 0314/0332).
  - `api/lib/services/cep.js`: **mock** de CEP e abrangência. Trocar por ViaCEP e pela base real de cidades atendidas.
  - `api/lib/services/pedidos.js`: local, grava em `data/pedidos.json`; no Azure, registra no log com `[PEDIDO]`. Trocar por CRM ou MK.
- `src/server.js`: servidor Express só para rodar localmente (`npm start`).
- `.github/workflows/azure-static-web-apps-thankful-coast-0fddc3c10.yml`: testa e publica no Azure a cada push na `main`.

## Publicação no Azure Static Web Apps

1. **Token de implantação:** o Static Web App está ligado a este repositório, e o Azure criou sozinho o secret `AZURE_STATIC_WEB_APPS_API_TOKEN_THANKFUL_COAST_0FDDC3C10`, usado pelo workflow `.github/workflows/azure-static-web-apps-thankful-coast-0fddc3c10.yml`. Se o token for redefinido no portal, atualize esse secret no GitHub.
2. **Segredo das conversas:** no portal do Azure, no Static Web App, abra **Configurações → Variáveis de ambiente** e crie `SESSION_SECRET` com um valor aleatório longo. Para gerar um valor:
   ```powershell
   node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"
   ```
   Sem ele, o bot usa um segredo de desenvolvimento, que é público no código. `/api/health` mostra `"segredoConfigurado": true` quando está certo.
3. **Publicar:** cada push na `main` roda os testes e publica. Para acompanhar, use a aba **Actions** do GitHub.
4. **Pedidos:** no Azure eles aparecem no log das funções (*Monitoramento* / Application Insights), nas linhas que começam com `[PEDIDO]`.

## Pedidos fora do roteiro

Se o cliente escrever algo que não é venda, o Coprelito reconhece e direciona (regras em `api/lib/engine/intents.js`):

| O cliente escreve algo como | Para onde vai |
|---|---|
| "minha internet caiu", "sem sinal", "modem piscando vermelho" | Dica rápida + suporte técnico 24h (0800) |
| "segunda via", "fatura", "fui cobrado" | Área do Cliente + 0800 |
| "quero cancelar" | Central 0800 com protocolo `AT-…` + oferta de plano melhor |
| "reclamação", "procon" | Equipe de relacionamento com protocolo `AT-…` |
| "vou me mudar" | Central 0800 + checar cobertura do novo endereço |
| "tem fidelidade?", "onde fica a loja?" | Responde na hora e volta ao mesmo passo |
| 3 mensagens seguidas sem entender | Pede para seguir pelas opções (sem oferecer atendente) |

Em todos os casos há o botão **Continuar de onde parei** (ou **Menu principal**). Cada encaminhamento é gravado em `data/pedidos.json` (`tipo: "encaminhamento"`), com o motivo, a mensagem e a etapa em que o cliente estava.

## Entendimento de texto (sem IA)

O arquivo `api/lib/engine/nlu.js` faz o bot entender o cliente escrevendo do jeito dele, só com regras:

- **Sinônimos por opção** (`SINONIMOS`): "lojinha" → empresa, "free fire" → jogos, "pode ser" → sim. Para ensinar uma frase nova, basta acrescentar na lista.
- **Erros de digitação**: "qeuro asinar" e "jgos" são entendidos (distância de edição).
- **Números e ordinais**: "moramos em 4", "três pessoas", "a segunda", "só eu".
- **Plano por texto**: "quero o de 600", "1 giga", "o mais barato", "o recomendado", "prime".
- **Dados no meio da frase**: "meu cep é 99010-100", "120 apto 3", "meu nome é…", "nasci em 15 de março de 1990", e-mail e celular em frases.
- **Papo social**: oi, obrigado, "é robô?", tchau, risadas. Responde e continua da mesma etapa.
- **Dúvidas frequentes** (`intents.js`): fidelidade, teste de 30 dias, instalação, fibra/upload, Wi-Fi, pagamento, promoção, cobertura, IP público, diferença entre planos, TV e móvel.
- **Quando não entende**, explica o que a etapa espera (mapa `AJUDA` em `flow.js`), variando a frase.

## Ofertas: upsell, cross-sell e downsell

| Tipo | Quando acontece | Exemplo |
|---|---|---|
| **Upsell** | Logo depois de escolher internet, TV ou móvel, se existe um degrau acima com diferença pequena (limites em `planos.json` → `ofertas`) | 400 Mega → 400 Mega Play por +R$ 7,00; Móvel Mega → Platinum por +R$ 10,00 |
| **Cross-sell** | Tela de adicionais: TV, móvel, fixo, **câmeras** e **nobreak**, com uma dica conforme o uso | Games/streaming → sugere nobreak; casa cheia → sugere câmera |
| **Downsell** | Botão **💸 Achei caro** no resumo, ou quando o cliente escreve "tá caro", "tem mais barato?" | Plano um degrau abaixo, tirar adicionais ou TV mais barata, sempre mostrando a economia |

Regras do upsell: só oferece plano que **chega no endereço**, que **não tira benefícios** que o cliente já tinha, e **uma vez por item**. "Não" ou "tá caro" na oferta mantém a escolha.

**Câmeras:** três modelos da página Câmeras Inteligentes, com valor mensal por câmera e instalação e app inclusos: Externa 360° (R$ 44,90), Externa Fixa (R$ 39,90) e Interna (R$ 31,90). O cliente escolhe o modelo e a quantidade (até 4 por modelo) e pode combinar modelos. Também entende frases como "quero 2 internas" ou "uma pra garagem".

**Nobreak:** Intelbras EFB 1201, R$ 19,90/mês.

## Pendências de negócio

O site não publica taxa de instalação, fidelidade, preços PJ, preço do satélite nem a lista oficial de cidades. O bot informa que essas condições são confirmadas pela equipe.
