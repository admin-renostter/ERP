# 🎯 GUIA MANUAL: Conectar ao VPS e Executar Scripts

## ⚠️ PROBLEMA:
- Seu SSH está configurado para aceitar APENAS chaves públicas
- A senha está desabilitada no servidor

## ✅ SOLUÇÃO: Use PuTTY (Graphical)

### Passo 1: Baixar PuTTY
1. Abra: https://www.chiark.greenend.org.uk/~sgtatham/putty/latest.html
2. Baixe: `putty.exe`
3. Execute o arquivo

### Passo 2: Configurar Sessão no PuTTY
1. **Host Name (or IP address):** `184.107.156.130`
2. **Port:** `22`
3. **Connection type:** SSH
4. No menu esquerdo, clique em **Auth**
5. **Private key file for authentication:** Deixe em branco (vamos usar senha)
6. Volte para **Session**
7. **Saved Sessions:** Digite `renostter-vps`
8. Clique em **Save**
9. Clique em **Open**

### Passo 3: Login
- **Login as:** `root`
- **Password:** `fAv6HvrSM6j7TeGJ`

### Passo 4: Executar Comandos (copie e cole no PuTTY)

```bash
cd /home/erp/renostter-erp

echo "✅ Entrando no diretório do projeto..."

psql -U renostter -d renostter -f migrations/001-password-security.sql

echo "✅ Migration executada!"

npm install

echo "✅ Dependências instaladas!"

npm start
```

## ⚙️ ALTERNATIVA: SSH Sem Autenticação de Chave

Se quiser usar SSH direto no PowerShell, descomente a autenticação por senha:

```powershell
# Editar arquivo config do SSH (criar se não existir):
# C:\Users\joaop\.ssh\config

# Adicionar:
Host 184.107.156.130
    HostName 184.107.156.130
    User root
    PasswordAuthentication yes
    PubkeyAuthentication no
```

Depois execute:
```powershell
ssh root@184.107.156.130
```

Ele pedirá a senha: `fAv6HvrSM6j7TeGJ`

---

## 📋 RESUMO

1. **Use PuTTY** (mais fácil) - interface gráfica
2. **Ou configure SSH** (mais técnico) - no arquivo config
3. Execute os comandos acima
4. A aplicação iniciará com `npm start`
5. Teste: `curl http://184.107.156.130:3000/health`

