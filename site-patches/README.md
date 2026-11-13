# Correções do site de Carreiras

O site (`/opt/renostter/django-trabalhe-conosco`) não é um repositório git na VPS. As correções chegam aqui pelo deploy do ERP e são aplicadas com `git apply` dentro de `/opt/renostter`. Os comandos de cada patch estão na conversa ou no doc da fase.
Quando o repositório `Site-Renostter` estiver atualizado, esta pasta pode ser removida.

## Comparação VPS × GitHub (13/11/2026)
`site-ref-2026-11-13.tar.gz` tem `django-trabalhe-conosco/` e `deploy/` como ficarão no GitHub (Site-Renostter, branch main).
Na VPS, o comando da conversa extrai em /tmp e gera `/root/site-drift.patch` com o que só existe na VPS, para levar ao GitHub.
Apague o arquivo depois da conferência.
