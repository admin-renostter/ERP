# Módulo de RH — Fase 3: contratação, colaboradores, desligamento e documentos

**Data:** 01/11/2026 · Plano: `docs/superpowers/plans/2026-11-01-rh-fase3-colaboradores.md` · Spec: `docs/superpowers/specs/2026-10-31-modulo-rh-design.md` (3D, 3E, 4B, 5)

## O que muda
| Onde | O quê |
|---|---|
| Quadro da vaga | Mover para **Contratado** abre o formulário de contratação (cargo, área, contrato, admissão, gestor, salário, CPF, acesso ao ERP). Cria o colaborador **em admissão**. Quando os contratados chegam ao número de vagas, a vaga vira **Preenchida** e sai do site. Contratado não volta para outra etapa. |
| Menu RH → **Colaboradores** | Lista com busca e filtro por situação (contatos mascarados). |
| Ficha do colaborador | Dados, editar, "Ver CPF" (registrado na auditoria), situação (ativo/afastado/férias), **Ativar** (conclui a admissão e cria/vincula o acesso ao ERP com convite por e-mail), **Desligar** (data + motivo; acesso desativado e sessões encerradas na hora), **Documentos** e **últimos acessos**. |
| Documentos | ASO, identidade, comprovante, contrato, contrato assinado, certificado, outro. PDF/JPG/PNG até 10 MB. Só RH, Admin e Super Admin abrem; cada abertura vai para a auditoria. "Remover" tira da ficha, mas o arquivo fica guardado pelo prazo legal. |

## Regras de acesso
| Perfil | Pode |
|---|---|
| Super Admin, Admin | Tudo, inclusive liberar acesso **Admin** ou **RH** ao ativar. Só o Super Admin desliga quem tem acesso Admin. |
| RH | Contratar, editar, ativar com acesso Técnico/Financeiro/sem acesso, desligar, documentos. |
| Gestor (gestor do colaborador) | Vê a ficha da sua equipe, sem CPF, salário, documentos e campos internos. |
| Técnico, Financeiro, Cliente | Nada. |

- CPF e salário ficam só cifrados no banco (`DB_ENCRYPTION_KEY`); a troca de chave (`scripts/rotate-db-encryption-key.js`) já inclui essas colunas.
- Ativar só vincula um acesso existente se for do mesmo perfil, não for Admin/Super Admin e não pertencer a outro colaborador ativo. Recontratação reativa o acesso antigo.
- Com o acesso criado, e-mail e perfil do colaborador mudam na tela de **Usuários**.

## Correção junto (sessões)
"Forçar novo login" (desligamento, exclusão de usuário e outras ações administrativas) passa a derrubar só os tokens emitidos **antes** da revogação. Antes, a pessoa ficava 30 dias sem conseguir entrar mesmo fazendo login de novo (afetava também a restauração de usuários).

## Publicação
Só o ERP (commit + push no GitHub Desktop; deploy automático). O deploy aplica também o nginx: `location /api/rh/` aceita uploads de até 11 MB (antes o limite geral de 2 MB barrava currículos maiores). Nenhuma variável nova.

## Roteiro de teste no navegador
1. Numa vaga aberta, leve um candidato até **Proposta** e mova para **Contratado** → preencha e confirme → abre a ficha "Em admissão".
2. **Ativar** → a pessoa recebe o e-mail de acesso; o usuário aparece em Usuários com perfil Técnico.
3. Envie um ASO em PDF → baixe → confira em "Últimos acessos".
4. **Ver CPF** → mostra completo.
5. **Desligar** → a sessão da pessoa cai na hora; ela não entra mais.

## Fica para a Fase 3b
Contrato automático (modelos CLT/PJ), n8n, assinatura pela Autentique, ativação automática após assinatura e aviso às demais candidaturas quando a vaga é preenchida.
