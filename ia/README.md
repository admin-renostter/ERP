# IA do ERP (FreeLLMAPI na VPS)

Roteador que junta as chaves gratuitas (Groq, Mistral, OpenRouter, Z.ai…) num endereço só,
compatível com OpenAI, com rodízio automático quando um provedor falha. Só o ERP enxerga
(rede interna `erp-net`); o painel abre por túnel SSH.

## Instalar (uma vez, no console da VPS)

```bash
cd /opt/renostter-erp
mkdir -p ia && umask 077
[ -f ia/.env ] || printf "ENCRYPTION_KEY=%s\n" "$(openssl rand -hex 32)" > ia/.env
docker compose -f docker-compose.ia.yml -p erp-ia up -d
docker logs erp-ia 2>&1 | grep "First-run setup code"
```

Guarde uma cópia de `ia/.env` fora da VPS: sem ela, as chaves cadastradas não abrem mais.

## Painel (túnel SSH)

No seu PC: `ssh -L 3101:127.0.0.1:3101 root@<vps>` e abra http://localhost:3101.
No primeiro acesso, crie a conta com o código do log (comando acima).

1. Em **Chaves**, cadastre Groq, Mistral, OpenRouter e Z.ai (chaves próprias da VPS).
2. Desligue os provedores "no key needed" (recebem o texto sem conta sua).
3. Em **Modelos → Estratégia**, escolha **Mais confiável**.
4. Copie a **chave de API unificada** e coloque no `.env` do ERP:
   `IA_API_KEY=...` e `IA_ATIVA=true`. Depois: `docker compose up -d app`.

## Variáveis do ERP

| Variável | Padrão | Para quê |
|---|---|---|
| `IA_ATIVA` | `false` | Liga as funções de IA |
| `IA_URL` | `http://erp-ia:3001/v1` | Endereço do roteador |
| `IA_API_KEY` | — | Chave unificada do painel |
| `IA_MODELO` | `auto` | Modelo pedido ao roteador |
| `IA_LIMITE_HORA` | `60` | Chamadas por usuário por hora |
| `IA_TIMEOUT_MS` | `30000` | Tempo máximo de uma resposta |

Dados pessoais (nome, CPF/CNPJ, e-mail, telefone, CEP, endereço) são trocados por marcadores
antes de sair do ERP e recolocados na resposta (`services/ia/mascara.js`). O ERP registra cada
chamada em `ia_uso` (tarefa, modelo, tempo, tokens, erro), sem guardar o texto.
