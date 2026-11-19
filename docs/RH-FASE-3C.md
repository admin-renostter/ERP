# RH Fase 3c — contrato editável e termo aditivo

## O que faz

| Momento | Botão na ficha | O que acontece |
|---|---|---|
| Rascunho / Aguardando aprovação | **Editar contrato** | Editor com o texto completo. Dados da ficha aparecem como campos azuis travados (`{{colaborador.salario}}` etc.) e se atualizam sozinhos. Salvar refaz o PDF. |
| Aguardando aprovação (texto alterado) | **Revisei as alterações do texto** + Aprovar e enviar | O envio é recusado (400 `RH_REVISAO_TEXTO`) sem a confirmação. |
| Enviado (sem assinatura completa) | **Editar contrato** | Pede confirmação, cancela o documento na Autentique (assinaturas parciais deixam de valer), volta para Aguardando aprovação. A versão nova precisa ser aprovada e assinada de novo. |
| Assinado | **Alterar contrato** | Cria um **termo aditivo** (novo contrato `tipo = 'aditivo'`, `origem_id` = contrato assinado). O contrato assinado nunca muda. O aditivo passa por edição, aprovação e assinatura pela Autentique. |
| Ficha alterada depois da assinatura | aviso **Contrato desatualizado** | Mudança em salário, cargo, área, tipo de contrato, admissão ou condições (jornada, horário, escopo…) fica em `rh_colaboradores.contrato_pendencias`. Botões: **Gerar termo aditivo** (já vem com uma cláusula por dado alterado) ou **Não precisa de aditivo** (auditado). Aditivo assinado limpa o aviso. |

Também: "Ver diferenças do modelo" (por parágrafo), "Voltar ao modelo padrão", "Renumerar cláusulas" e histórico (contrato + aditivos) na ficha.

## Regras

- Só RH, Admin e Super Admin. Antes e depois do texto ficam na auditoria (`RH_CONTRATO_TEXTO_EDITADO`) — com os campos `{{...}}`, sem dados pessoais.
- O HTML salvo passa por lista branca (h1–h3, p, br, listas, negrito/itálico, sem atributos); campo `{{...}}` desconhecido é recusado.
- Aditivo recusado, expirado ou cancelado **não** desfaz a contratação; e-mails próprios (assinatura, lembrete, "aditivo assinado", checklist com eSocial S-2206).
- Aditivo só para colaborador ativo, afastado ou em férias, com contrato assinado no ERP; um em andamento por vez.
- CLT: o aditivo cita o art. 468 (alteração por mútuo consentimento, sem prejuízo ao empregado). Mudança de tipo de vínculo (CLT → PJ) gera alerta: normalmente é rescisão e contrato novo.

## API

- `GET /api/rh/contratos/:id/texto` — texto com `{{campos}}`, valores atuais, modelo (para comparar)
- `PUT /api/rh/contratos/:id/texto` `{ html, confirmar_cancelamento? }`
- `DELETE /api/rh/contratos/:id/texto` — volta ao modelo
- `POST /api/rh/contratos/:id/enviar` `{ revisado }`
- `POST /api/rh/colaboradores/:id/aditivo`
- `DELETE /api/rh/colaboradores/:id/contrato/pendencias`
- `GET /api/rh/colaboradores/:id/contrato` agora traz `personalizado`, `historico`, `pendencias`, `base_assinado`

Banco (automático no start): `rh_contratos.html_personalizado, texto_editado_por, texto_editado_em, origem_id, aditivo_numero`; `rh_colaboradores.contrato_pendencias`. n8n: sem mudança (os aditivos usam os mesmos eventos `rh.contrato.*`).
