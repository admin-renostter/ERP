# Tema Renostter no CRM (DeskcommCRM)

As cores do ERP (`css/global.css`) aplicadas ao CRM como **extensão de tema** — o caminho oficial do CRM para trocar fundo, cartões, textos e bordas sem editar o código (sobrevive às atualizações).

| Arquivo | O que é |
|---|---|
| `tema-renostter-1.0.0.json` | o pacote (manifesto declarativo com `contributions.theme`, claro e escuro) |
| `catalogo-renostter.json` | o catálogo que se sobe no CRM; aponta para `https://crm.renostter.com/packages/<sha256>.json` |
| `gerar-tema.mts` | gera os dois e valida com o mesmo código do CRM v1.123.0 (`lib/extensions/manifest.ts`) |

O pacote é servido pelo `erp-nginx` (`nginx/conf.d/crm.conf`, `location = /packages/<sha256>.json`) byte a byte; o CRM confere o sha256.

## Aplicar
1. CRM → **Extensões** (`/app/extensions`) → aba **Catálogo** → enviar `catalogo-renostter.json` → instalar **Tema Renostter**.
2. CRM → **/admin/marca** → **Tema da plataforma** → escolher **Tema Renostter** (vale para login, admin e todas as empresas).
3. Cor de ação (botões, links, foco): **/admin/marca** → Cor da marca `#00AEEF` (a do ERP).
4. Cada pessoa escolhe claro/escuro em **Configurações → Aparência**; o ERP é escuro.

## Mudar uma cor
Edite `gerar-tema.mts`, suba a versão (1.0.1), rode `npx tsx gerar-tema.mts`, troque o bloco do `crm.conf` (novo sha256 e conteúdo) e envie o catálogo novo com `revision` maior.
