# Tela "Atualizando..." quando o app do CRM esta fora (502/504 gerados pelo nginx)
error_page 502 504 =503 /__atualizando.html;
location = /__atualizando.html {
    internal;
    alias /etc/nginx/conf.d/paginas/atualizando.html;
    default_type text/html;
    charset utf-8;
    add_header Cache-Control "no-store" always;
    add_header Retry-After "30" always;
}
# Teste: sempre da 502 e deve mostrar a tela acima
location = /__teste-atualizando {
    proxy_pass http://127.0.0.1:9;
}
