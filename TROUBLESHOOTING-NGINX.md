# 🔧 Troubleshooting - Se o NGINX Fix Não Funcionar

## Checklist Rápido

### 1. Conectividade ao VPS
```bash
ping 184.107.156.130
```

### 2. SSH Funcionando?
```bash
ssh root@184.107.156.130 "echo OK"
```

### 3. Arquivo Foi Criado?
```bash
ssh root@184.107.156.130 "head -5 /opt/renostter-erp/nginx/conf.d/default.conf"
```
Deve mostrar `# Renostter ERP`

### 4. Sintaxe NGINX OK?
```bash
ssh root@184.107.156.130 "docker exec renostter-nginx nginx -t"
```
Deve retornar `successful` ou `test passed`

### 5. Pasta Portal Existe?
```bash
ssh root@184.107.156.130 "ls /opt/renostter-erp/portal/index.html"
```

### 6. Containers Rodando?
```bash
ssh root@184.107.156.130 "docker ps | grep -E nginx|app"
```
Deve mostrar containers com status `Up`

### 7. Teste HTTP
```bash
curl -s http://184.107.156.130/ | head -10
```
Deve retornar HTML (contendo `<html>`, `<!DOCTYPE`, etc), NÃO JSON

---

## Problemas Comuns

### NGINX diz "test failed"
Há erro de sintaxe. Ver logs:
```bash
ssh root@184.107.156.130 "docker logs renostter-nginx | tail -20"
```

### Portal folder not found
Pasta não existe em `/opt/renostter-erp/portal`. Procurar:
```bash
ssh root@184.107.156.130 "find /opt/renostter-erp -name 'index.html' 2>/dev/null"
```
Atualizar o path no NGINX se necessário.

### Still getting JSON
Container não recarregou. Forçar reinício:
```bash
ssh root@184.107.156.130 "docker restart renostter-nginx && sleep 3 && curl -s http://localhost/ | head -5"
```

### Connection refused
Container não está rodando:
```bash
ssh root@184.107.156.130 "docker restart renostter-nginx renostter-app"
```

---

## Debug Avançado

### Ver tráfego live
```bash
ssh root@184.107.156.130 "docker logs -f renostter-nginx"
```

### Testar API direto (porta 3000)
```bash
curl -s http://184.107.156.130:3000/ | head -5
```

### Testar NGINX direto
```bash
ssh root@184.107.156.130 "curl -s http://localhost/ | head -10"
```

---

## Report Completo (para pedir ajuda)

Copie e cole no VPS, depois forneça a saída:

```bash
ssh root@184.107.156.130 << 'EOF'
echo "=== Docker Status ==="
docker ps -a | head -10

echo "=== Portal Files ==="
ls /opt/renostter-erp/portal/ 2>/dev/null | head -10

echo "=== NGINX Config (primeiro 15 linhas) ==="
head -15 /opt/renostter-erp/nginx/conf.d/default.conf

echo "=== NGINX Test ==="
docker exec renostter-nginx nginx -t 2>&1

echo "=== HTTP Response ==="
curl -s http://localhost/ | head -20

echo "=== NGINX Logs (último erro) ==="
docker logs renostter-nginx 2>&1 | tail -10
EOF
```

