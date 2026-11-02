# Módulo de RH — Fase 3b: contratos automáticos (Autentique + n8n)

**Data:** 02/11/2026 · Plano: `docs/superpowers/plans/2026-11-01-rh-fase3b-contratos.md` · n8n: `n8n/README.md`

## Como fica a contratação
1. No quadro da vaga, **Contratado** (CLT, PJ ou Freelancer) cria a ficha "Em admissão" e um **contrato rascunho**. Estágio continua sem contrato automático.
2. O PDF é gerado a partir do modelo (pelo n8n, na hora, ou pelo botão **Gerar PDF** na ficha). O RH recebe o aviso "pronto para revisão".
3. Na ficha, seção **Contrato**: **Baixar PDF** → revisar → **Aprovar e enviar**. Vão para a Autentique o colaborador e o representante da empresa.
   - Acesso Admin ou RH ao ERP: só Admin/Super Admin aprova o envio.
   - Sem e-mail na ficha: o envio é recusado com mensagem.
   - Autentique fora do ar: o contrato continua "aguardando aprovação" com o erro; é só tentar de novo.
4. **Assinado** (webhook da Autentique): o PDF assinado vai para Documentos, o colaborador fica **Ativo** e recebe o convite de acesso ao ERP. O n8n manda boas-vindas, avisa o gestor e envia o checklist de admissão ao RH.
5. **Recusado**, **10 dias sem assinatura** (rotina 06:00) ou **Cancelar contratação**: a candidatura volta para **Proposta**, a vaga preenchida reabre, e a ficha é apagada — ou fica **Desligada** se já tiver documentos próprios (ASO, contrato em papel etc.). Cancelar/expirar invalida o link na Autentique. Contrato criado à mão (sem candidatura) só é encerrado; a ficha continua.
6. Lembretes (n8n): link de assinatura ao enviar → 2 dias: lembrete → 5 dias: lembrete + aviso ao RH.

## Modelos
`Contratos → Modelos` passa a ter **Contrato de Trabalho (CLT)** e **Contrato de Prestação de Serviços (PJ)** (slugs `rh-contrato-clt`, `rh-contrato-pj`), criados no primeiro uso. São **modelos-base: revise com advogado/contador** antes do primeiro envio real e apague a linha de aviso do topo.
Variáveis: `{{colaborador.nome|cpf_fmt|email|cargo|area|admissao_fmt|salario}}`, `{{empresa.nome|cnpj|endereco|cidade|estado}}` (do `.env`: `COMPANY_*`), `{{hoje_extenso}}`.

## Variáveis novas (`/opt/renostter-erp/.env`)
| Variável | Para quê |
|---|---|
| `AUTENTIQUE_TOKEN` | já existente — sem ele, em produção o envio é recusado |
| `AUTENTIQUE_WEBHOOK_SECRET` | já existente — o mesmo segredo cadastrado no webhook do painel da Autentique |
| `RH_REPRESENTANTE_NOME` / `RH_REPRESENTANTE_EMAIL` | quem assina pela empresa (sem eles, assina quem aprovou o envio) |
| `RH_EVENTS_SECRET` | segredo entre ERP e n8n (gerado na VPS) |
| `N8N_WEBHOOK_URL` | `http://erp-n8n:5678/webhook/rh` |
| `ERP_PUBLIC_URL` | opcional, links dos e-mails (padrão `https://erp.renostter.com`) |

## Webhook no painel da Autentique
URL: `https://erp.renostter.com/api/webhooks/autentique` · eventos: **documento finalizado** (`document.finished`), **assinatura aceita** e **assinatura recusada** (`signature.accepted`, `signature.rejected`) · segredo = `AUTENTIQUE_WEBHOOK_SECRET`.
Documentos que não são contratos do RH seguem o fluxo antigo, sem mudança.

## Segurança
- Webhook: HMAC-SHA256 do corpo bruto, comparação em tempo constante; reenvios da Autentique não duplicam nada e completam etapas que falharam.
- ERP ↔ n8n: eventos e chamadas assinados com `RH_EVENTS_SECRET`; as rotas do n8n só existem na rede Docker (`/api/rh/integracao/` dá 404 por fora). O n8n não tem credencial de e-mail nem acesso ao banco.
- O ERP nunca depende do n8n: sem ele, os eventos ficam na fila e tudo é feito pela ficha.
