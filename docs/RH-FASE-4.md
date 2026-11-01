# Módulo de RH — Fase 4: certificações e desempenho

**Data:** 01/11/2026 · Plano: `docs/superpowers/plans/2026-11-01-rh-fase4-certificacoes-desempenho.md` · Spec: `docs/superpowers/specs/2026-10-31-modulo-rh-design.md` (4A, 4C)

## O que muda
| Onde | O quê |
|---|---|
| Ficha do colaborador → **Certificações** | NR-10, NR-35, NR-12, NR-06, ASO, CNH, PMOC/ART ou outra; número, emissão, validade e o arquivo (um documento já enviado). Situação calculada: **Válida**, **Vence em breve** (até 30 dias) ou **Vencida**. Sem validade = não vence. |
| E-mails de alerta | Todo dia às 07:00 (Brasília): aviso 30 dias antes, 7 dias antes e no dia do vencimento, para RH/Admin da empresa e o gestor do colaborador. Um e-mail por marco; se o e-mail não sair, tenta de novo no dia seguinte. Nova validade recomeça os avisos. Desligar o envio: `RH_ALERTAS_CRON_ENABLED=false`. |
| Chamados → atribuir técnico | Técnico com **NR-10 ou NR-35 vencida**: aviso e justificativa obrigatória (fica na auditoria como `RH_ATRIBUICAO_COM_NR_VENCIDA`). Não bloqueia. Vale para reatribuir, transferir e criar chamado. |
| Ficha → **Desempenho** | Últimos 30/90 dias ou 12 meses: atendidos, concluídos, SLA cumprido, tempo médio, CSAT, reaberturas e certificações em dia. Clique no número para ver os chamados. |
| Colaboradores → **Desempenho da equipe** | Tabela comparativa (RH/Admin). |
| Painel do técnico | Card "Minhas certificações" (só leitura). |

## Como os números são calculados
- **Atendidos:** chamados do técnico abertos no período. **Concluídos:** com data de conclusão (status "Resolvido") no período.
- **SLA cumprido:** concluídos dentro do prazo de resolução do contrato **ativo** do cliente (`sla_resolucao_horas`); sem contrato, 72 h.
- **Tempo médio:** da abertura à conclusão. **CSAT:** média das avaliações do técnico no período. **Reaberturas:** concluídos que foram reabertos.
- Só aparece para colaborador com acesso ao ERP vinculado (os chamados são do usuário técnico). Período sem chamados mostra "—".

## Quem vê
RH/Admin/Super Admin: tudo. Gestor do colaborador: certificações (sem número nem arquivo) e desempenho. Técnico: só as próprias certificações.

## Publicação
Só o ERP (commit + push; deploy automático). Nenhuma variável obrigatória nova; o envio usa o SMTP já configurado (Brevo).

## Roteiro de teste
1. Na ficha de um técnico ativo, cadastre uma NR-35 com validade de ontem.
2. Em Chamados, atribua um chamado a ele → aparece o aviso e pede justificativa.
3. Cadastre outra certificação vencendo em 5 dias → no dia seguinte, às 07:00, chega o e-mail de 7 dias.
4. Veja o Desempenho da ficha e a tabela "Desempenho da equipe".
