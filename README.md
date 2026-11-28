# Loja — Árvore de Natal Retrátil (R$ 244,99)

Node.js + Express + SQLite. Pagamento pelo **Checkout Pro do Mercado Pago** (Pix e cartão em página hospedada: sua loja nunca toca em dados de cartão). O preço é sempre definido no servidor.

## 1. Rodar no seu computador
```bash
npm install
cp .env.example .env     # preencha (veja abaixo)
npm start                # http://localhost:3000   |   painel: /admin.html
```
Precisa de Node 18+.

## 2. Mercado Pago (o que só você pode fazer)
1. Crie/entre na conta em mercadopago.com.br e abra **Seu negócio → Configurações → Credenciais** (ou developers: *Suas integrações* → criar aplicação → "Checkout Pro").
2. Copie o **Access Token** de *teste* para `MP_ACCESS_TOKEN` e teste tudo. Depois ative as credenciais de **produção** (exige dados da conta/negócio) e troque o token.
3. **Webhook**: em *Suas integrações → Webhooks*, configure a URL `https://SEU-DOMINIO/webhook`, evento **Pagamentos**. Copie a *assinatura secreta* para `MP_WEBHOOK_SECRET`.
4. O servidor nunca confia no navegador: ao receber o aviso, consulta o pagamento direto na API do Mercado Pago e confere o valor.

## 3. Testar pagamentos
- Com token de **teste**, use as *contas de teste* e *cartões de teste* da documentação do Mercado Pago (developers → Testes). Pix de teste também aparece no checkout.
- Fluxo: escolher tamanho → carrinho → *Finalizar compra* (vai ao Mercado Pago) ou *Gerar link de pagamento* (copiar / WhatsApp). Acompanhe em `/pedido.html?c=CODIGO` e no painel (botão *Atualizar* força a consulta).
- Para o webhook funcionar em testes locais use um túnel (ex.: `cloudflared tunnel --url http://localhost:3000`) e coloque a URL https em `BASE_URL`. Mesmo sem webhook, a página do pedido e o botão *Atualizar* consultam o status.

## 4. Publicar online (Render, exemplo)
O SQLite precisa de **disco persistente**.
1. Suba a pasta num repositório no GitHub (o `.env` e o `.db` já estão no `.gitignore`).
2. Render → *New Web Service* → seu repositório. Build: `npm install`. Start: `npm start`.
3. Adicione um **Disk** (ex.: montado em `/data`) e defina `DB_PATH=/data/loja.db`.
4. Em *Environment*, cadastre todas as variáveis do `.env.example`; `BASE_URL=https://seudominio.com.br`.
(Alternativas: Railway/Fly.io com volume, ou uma VPS com `pm2` + Nginx + HTTPS.)

## 5. Domínio
Registre em registro.br (ou outro). No Render: *Settings → Custom Domains → Add*, e crie no DNS o registro que ele indicar (CNAME para `www`, A/ALIAS para o domínio raiz). O HTTPS é emitido automaticamente. Depois atualize `BASE_URL` e a URL do webhook.

## 6. Antes de abrir a loja
- **Fotos**: coloque suas fotos em `public/img/arvore.jpg` (a ilustração é só um substituto). Use imagens que você tenha direito de usar — não copie as de outro anunciante.
- **Painel** (`/admin.html`): defina WhatsApp (`5511999999999`), confirme preço, tamanhos, estoque e o **texto de entrega** (frete e prazo reais).
- Revise os textos de troca/devolução e privacidade em `public/index.html` e inclua o nome/CNPJ da sua empresa.
- "Queima de estoque" é uma alegação comercial: só mantenha se for verdadeira.

## Estrutura
```
server.js        API, pedidos, Mercado Pago, webhook, admin
public/index.html  loja + carrinho + checkout
public/pedido.html aprovado / pendente / recusado
public/admin.html  painel (pedidos, links, preço, WhatsApp, tamanhos, estoque)
```
## Limitações desta versão
Sem cálculo automático de frete (total = produto × quantidade), sem e-mails automáticos, um único administrador.
