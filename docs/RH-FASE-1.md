# Módulo de RH — Fase 1 (Recrutamento no ERP)

**Spec:** `docs/superpowers/specs/2026-10-31-modulo-rh-design.md` · **Plano:** `docs/superpowers/plans/2026-10-31-rh-fase1-recrutamento.md`

## O que a Fase 1 entrega
- Perfil **RH** (cadastrado em Usuários). Entra direto em **Recrutamento** (`/crm/admin/rh-vagas.html`).
- **Vagas** com aprovação: rascunho → em aprovação → aberta (ou ajustes solicitados / rejeitada) → pausada / preenchida / encerrada. O RH não aprova vaga criada por ele; Admin e Super Admin aprovam qualquer uma.
- **Quadro de etapas** por vaga (`rh-vaga.html?id=...`): Recebido · Triagem · Entrevista · Teste técnico · Proposta · Contratado · Reprovado · Desistiu.
- **Ficha da candidatura**: contato, currículo (download auditado), mover etapa, agendar entrevista, avaliar (1–5), anotações, histórico.
- **Cadastro manual** de candidato (indicação) com currículo PDF/DOC/DOCX até 5 MB e e-mail de confirmação opcional.
- **Reprovação** com motivo interno obrigatório e e-mail de retorno opcional (o motivo não vai ao candidato).
- **Gestor de área**: quem é escolhido como gestor da vaga vê só aquela vaga (link "Recrutamento" aparece para ele), move etapas, agenda e avalia, baixa currículos; não cria vagas nem candidatos.
- Ainda **não**: candidaturas vindas do site (Fase 2) e contratação (Fase 3 — mover para "Contratado" mostra aviso).

## Onde ficam os dados
| Item | Onde |
|---|---|
| Tabelas | `rh_vagas`, `rh_candidatos`, `rh_candidaturas`, `rh_eventos`, `rh_arquivos` (criadas pelo `ensureSchema` ao subir o app) |
| Currículos | `/app/uploads/rh/<empresa>/<ano>/<mês>/<uuid>.<ext>` no volume `erp-uploads` (já no backup diário e no Drive criptografado). Nome real só no banco; SHA-256 conferido a cada download |
| Auditoria | `logs_auditoria`: `RH_VAGA_*`, `RH_CANDIDATO_CRIADO`, `RH_ETAPA_MOVIDA`, `RH_ARQUIVO_ABERTO` (com IP) |

## API (`/api/rh`, exige login)
| Método | Rota | Quem |
|---|---|---|
| GET | `/vagas` (`?situacao=`, `?minhas=1`) | staff: todas; demais: só as que gerem |
| POST | `/vagas` | staff |
| GET/PATCH | `/vagas/:id` | quem vê a vaga; edição só em rascunho/ajustes |
| POST | `/vagas/:id/acao` `{acao, motivo}` | conforme a ação |
| POST | `/vagas/:id/duplicar` | staff |
| GET | `/vagas/:id/candidaturas` | quem vê a vaga (contatos mascarados) |
| POST | `/vagas/:id/candidaturas` (multipart, campo `curriculo`) | staff |
| GET | `/candidaturas/:id` | quem vê a vaga |
| POST | `/candidaturas/:id/etapa` `{para, motivo, enviarRetorno}` | quem vê a vaga |
| POST | `/candidaturas/:id/eventos` | quem vê a vaga |
| GET | `/arquivos/:id` | quem vê a vaga (download, `no-store`, auditado) |
| GET | `/equipe` | staff (nome e perfil, para gestor/entrevistador) |

Staff = Super Admin, Admin, RH. Vaga ou candidatura fora do alcance responde **404**.

## Verificação em produção
```bash
journalctl -u erp-deploy.service --since "-10min" --no-pager | grep -E "Deploy|Falha|site:"
docker logs erp-app --since 5m 2>&1 | grep "ensureSchema\]"          # N/N, sem "falhou"
docker exec erp-app node -e "
const {signAccessToken}=require('./middleware/authJWT');
const tk=signAccessToken({userId:'diag',role:'superadmin',name:'diag',tenantId:'tnt_default'});
(async()=>{for(const u of ['/api/rh/vagas','/api/rh/equipe']){const r=await fetch('http://localhost:3000'+u,{headers:{Authorization:'Bearer '+tk}});console.log(r.status,u)}
const r=await fetch('http://localhost:3000/api/rh/vagas');console.log(r.status,'sem token');process.exit(0)})()" 2>&1 | grep -E "^[0-9]{3}"
docker exec erp-postgres sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "select acao, count(*) from logs_auditoria where acao like '"'"'RH_%'"'"' group by 1;"'
```
Esperado: `200 /api/rh/vagas`, `200 /api/rh/equipe`, `401 sem token`.

## Roteiro no navegador
1. Usuários → Novo usuário com perfil **RH** (e-mail de teste seu) → criar a senha pelo link.
2. Entrar como RH → Recrutamento → **+ Nova vaga** (escolha um gestor) → **Enviar para aprovação**.
3. Tentar aprovar como RH → recusado. Entrar como Super Admin → **Aprovar e publicar**.
4. Candidatos → **+ Adicionar candidato** com um PDF → abrir a ficha → baixar o currículo.
5. Mover até **Proposta**, agendar e avaliar uma entrevista, anotar.
6. Adicionar outro candidato → Reprovar com motivo e "enviar e-mail de retorno".
7. Entrar como o gestor da vaga → ver só essa vaga; tentar abrir outra vaga pela URL → "Vaga não encontrada".
8. Conferir a auditoria (comando acima).

## Testes
`cd cora-api && TEST_DATABASE_URL=postgresql://... node --test tests/*.test.js` — sem a variável, os testes de banco são pulados; o CI do GitHub sobe um PostgreSQL 16 e roda todos.
