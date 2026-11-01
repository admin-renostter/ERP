# Módulo de RH — Fase 5: LGPD dos candidatos e banco de talentos

**Data:** 01/11/2026 · Plano: `docs/superpowers/plans/2026-11-01-rh-fase5-lgpd-banco-talentos.md` · Spec: `docs/superpowers/specs/2026-10-31-modulo-rh-design.md` (3C, 5)

## O que muda
| Onde | O quê |
|---|---|
| Menu RH → **Candidatos** → Banco de talentos | Busca entre quem aceitou o banco de talentos (por nome, palavra do currículo e área) e **Convidar para vaga**: cria a candidatura em "Recebido" com uma cópia do currículo. |
| Candidatos → **Pedidos do titular** | Localiza o candidato (nome/e-mail) para **Exportar dados** (JSON para enviar à pessoa) ou **Excluir dados** (Admin/Super Admin). |
| Candidatos → **Retenção (LGPD)** | Prévia: quantos já passaram do prazo e quem vence em 30 dias. O Super Admin pode rodar na hora. |
| Rotina diária 03:30 | Anonimiza quem passou do prazo. Desligar: `RH_RETENCAO_CRON_ENABLED=false`. |
| `privacidade.html` | Nova seção "Candidatos a vagas" (finalidade, 30 dias / 6 meses, direitos). |

## Prazos (por pessoa)
- Processo em andamento numa vaga ativa → guarda.
- Contratado → segue o prazo do colaborador (nunca entra na rotina nem no pedido de exclusão).
- Fim do processo (reprovação, desistência ou vaga encerrada) + **30 dias**; com banco de talentos aceito, + **6 meses**.
- Sem candidatura (ex.: vaga excluída) → conta da data do cadastro.

**Anonimizar** apaga nome, e-mail, telefone, cidade, LinkedIn, mensagem, texto e arquivo do currículo, motivo de reprovação, anotações e local de entrevista. Ficam etapa, datas, origem e vaga (estatística). A pessoa some do quadro da vaga. Tudo fica na auditoria sem dados pessoais.

## Junto (pendências)
- Gestor da vaga e entrevistador precisam ser usuários da empresa.
- Lista da equipe (escolha de gestor/entrevistador) mostra só quem é da empresa e não está na lixeira.

## Pendente para depois
- Candidatura enviada pelo site para vaga que fechou no meio do caminho: hoje é recusada com aviso; guardá-la direto no banco de talentos exige mudança no site (junto com a atualização do repositório `Site-Renostter`).

## Roteiro de teste
1. Candidatos → Banco de talentos: busque uma palavra do currículo e convide alguém para uma vaga aberta → aparece no quadro em "Recebido".
2. Pedidos do titular: busque um candidato e exporte → baixa o JSON.
3. Retenção (Admin): confira a prévia.
