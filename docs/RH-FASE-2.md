# Módulo de RH — Fase 2: vagas sincronizadas entre ERP e site de Carreiras

**Data:** 31/10/2026 · Spec: `docs/superpowers/specs/2026-10-31-rh-fase2-integracao-carreiras-design.md` · Plano: `docs/superpowers/plans/2026-10-31-rh-fase2-integracao-carreiras.md`

## O que muda
- **A vaga existe num lugar só: o ERP.** Criar, editar, enviar, aprovar, pausar, encerrar — pelo ERP ou pelo Painel RH do site — grava no mesmo registro. O outro lado vê na hora (o ERP avisa o site; no pior caso, em até 60 s).
- **"Trabalhe Conosco"** mostra só vagas **abertas e não vencidas** do ERP. Se o ERP cair, o site mostra a última lista conhecida e continua aceitando candidaturas.
- **Candidatura feita no site** cai no quadro do ERP (etapa "Recebido", origem "Site", com currículo, nota de aderência e consentimento do banco de talentos). O e-mail "Recebemos sua candidatura" sai do ERP. Depois de entregue, o site apaga o currículo e os dados pessoais.
- **Painel RH do site** age como o usuário do ERP **com o mesmo e-mail**. Quem não tem conta no ERP vê o aviso "Peça ao administrador para criar seu acesso no ERP com este e-mail". As regras são as do ERP (ex.: perfil RH não aprova a própria vaga) e a auditoria registra o usuário real com `via: "site"`.

## Como funciona (resumo técnico)
| Peça | Onde |
|---|---|
| API interna `/api/rh/integracao/*` (HMAC + ator) | ERP `cora-api/routes/rh-integracao.js`, `services/rh/integracao.js` |
| Aviso "vagas mudaram" → site | ERP `services/rh/notificarSite.js` → site `POST /integracao/erp/vagas-mudaram` |
| Cliente assinado, cache, conversões | site `careers/services/erp_client.py` |
| Entrega com retentativa (1, 5, 15, 60 min; depois 6 h; até 3 dias) | site `careers/tasks.py#entregar_ao_erp` + rede de segurança `reenfileirar_pendentes` (a cada 30 min) |
| Migração das vagas/candidaturas antigas | site `python manage.py exportar_para_erp` |

- Tudo pela rede Docker interna `renostter_renostter-net` (`http://erp-app:3000` e `http://renostter-web:8000`). O nginx do ERP devolve **404** para `/api/rh/integracao/` vindo de fora.
- Assinatura: `HMAC-SHA256(RH_INTEGRATION_SECRET, ts \n MÉTODO \n caminho?query \n sha256(corpo) \n ator \n chave)`, validade 5 min; a mesma escrita assinada não é aceita duas vezes.
- Candidatura idempotente por `X-Idempotency-Key`: reenvios devolvem o mesmo id.

## Implantação (ordem: ERP → segredo → site → migração)

### 1. ERP
Commit + push no GitHub Desktop (repositório `ERP`). O deploy automático aplica em ~2 min, inclusive o nginx e a entrada do `erp-app` na rede do site. Até o passo 2 a integração responde "não configurada" (sem efeito para quem usa só o ERP).

### 2. Segredo compartilhado (no console da VPS — não cole o valor no chat)
Primeiro, descubra a pasta do compose do site (não mostra segredos):
`docker inspect renostter-web --format '{{index .Config.Labels "com.docker.compose.project.working_dir"}}'`
— abaixo ela aparece como `/opt/renostter/deploy`; troque se for outra. Confira também que o site lê esse `.env` (`env_file` no compose).
```bash
S=$(openssl rand -hex 32)
printf '\nRH_INTEGRATION_SECRET=%s\nCARREIRAS_INTERNAL_URL=http://renostter-web:8000\n' "$S" >> /opt/renostter-erp/.env
printf '\nRH_INTEGRATION_SECRET=%s\nERP_INTERNAL_URL=http://erp-app:3000\n' "$S" >> /opt/renostter/deploy/.env   # .env do site
unset S
cd /opt/renostter-erp && docker compose up -d --no-deps --force-recreate app
```
Conferir (mostra só se existe, nunca o valor): `grep -c '^RH_INTEGRATION_SECRET=' /opt/renostter-erp/.env /opt/renostter/deploy/.env` → `1` em cada.

### 3. Site de Carreiras
Publicar o código novo (`Site-Renostter`), recriar a imagem e subir `renostter-web` e `renostter-worker`; depois:
```bash
docker exec renostter-web python manage.py migrate careers
```
Teste rápido de dentro do site (deve listar as vagas abertas do ERP):
```bash
docker exec renostter-web python manage.py shell -c "from careers.services.erp_client import ErpClient; print([v.title for v in ErpClient().vagas_publicas()])"
```

### 4. Usuários do Painel RH
Cada pessoa que usa o Painel RH do site precisa de usuário **ativo no ERP com o mesmo e-mail**. Hoje: `joaopaulo_pmartins@outlook.com` já tem; **`adminrenostter@gmail.com` não tem** — criar no ERP (Usuários → Novo, perfil RH ou Admin).

### 5. Migração das vagas antigas do site
```bash
docker exec renostter-web python manage.py exportar_para_erp --ator joaopaulo_pmartins@outlook.com          # simulação
docker exec renostter-web python manage.py exportar_para_erp --ator joaopaulo_pmartins@outlook.com --apply  # grava
```
Vagas não arquivadas vão para o ERP na situação equivalente (com `origem_ref = site:<id>`; rodar de novo não duplica e continua de onde parou). Candidaturas antigas dentro do prazo vão para as vagas que ficarem **abertas**, sem novo e-mail ao candidato.

## Roteiro de teste no navegador
1. Criar uma vaga no ERP, enviar e aprovar com outro usuário → aparece em carreiras.renostter.com.
2. Criar uma vaga no Painel RH do site → aparece no ERP (Vagas) como rascunho; aprovar no ERP → aparece no site.
3. Pausar no Painel RH do site → some do site e aparece "Pausada" no ERP.
4. Candidatar-se no site (com PDF) → em até 1 min cai no quadro do ERP, origem "Site"; o Painel RH do site mostra "Entregue ao ERP".
5. Usuário do site sem conta no ERP tenta criar vaga → aviso para pedir acesso.

## Se algo der errado
- **Reverter o site:** voltar a imagem anterior de `renostter-careers` (as candidaturas continuam gravadas localmente; a migração 0007 só acrescenta colunas).
- **Reverter o ERP:** reverter o commit no GitHub Desktop e enviar; o deploy automático volta a versão.
- **Candidatura "Falhou" no Painel RH:** o RH recebe e-mail; os dados ficam no site até o prazo de 30 dias. Corrigido o motivo, reabrir com `Application.objects.filter(pk=ID).update(erp_status='pendente')` e aguardar o reenvio automático.

## Pendências conhecidas (próximas fases)
- Vaga que fecha entre a listagem e o envio: a candidatura é recusada com aviso ao candidato; levá-la ao banco de talentos fica para a Fase 5 (LGPD).
- A proteção contra repetição de assinatura fica na memória do app (zera ao reiniciar; o carimbo de 5 min continua valendo).
- O botão "Nova vaga" aparece para gestores no site, mas o ERP só deixa RH/Admin criarem (o aviso aparece ao salvar).
- `/integracao/erp/vagas-mudaram` também responde pelo domínio público do site; exige assinatura e só limpa o cache.
