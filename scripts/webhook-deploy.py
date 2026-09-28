#!/usr/bin/env python3
"""Webhook Deploy Script para VPS - Com suporte a inicialização de schema"""

from flask import Flask, request, jsonify
import os
import subprocess
import json
from datetime import datetime
from functools import wraps

app = Flask(__name__)

WEBHOOK_TOKEN = os.getenv('WEBHOOK_TOKEN', 'seu-token-aqui')
REPO_PATH = '/opt/renostter-erp'
LOG_FILE = '/var/log/webhook-deploy.log'

def log_message(message):
    """Log de mensagens"""
    timestamp = datetime.now().isoformat()
    log_entry = f"[{timestamp}] {message}\n"
    print(log_entry, end='')
    try:
        with open(LOG_FILE, 'a') as f:
            f.write(log_entry)
    except:
        pass

def require_token(f):
    """Decorator para validar token de autenticação"""
    @wraps(f)
    def decorated_function(*args, **kwargs):
        token = request.headers.get('Authorization', '').replace('Bearer ', '')
        if token != WEBHOOK_TOKEN:
            log_message(f"❌ Acesso negado - Token inválido: {token[:10]}...")
            return jsonify({
                'success': False,
                'message': 'Unauthorized - Invalid token'
            }), 401
        return f(*args, **kwargs)
    return decorated_function

@app.route('/health', methods=['GET'])
def health():
    """Health check endpoint"""
    return jsonify({
        'status': 'healthy',
        'service': 'webhook-deploy',
        'timestamp': datetime.now().isoformat()
    }), 200

@app.route('/deploy', methods=['POST'])
@require_token
def webhook_deploy():
    """Endpoint para receber requisições de deploy (compatível com GitHub Actions)"""
    try:
        data = request.get_json() or {}
        log_message(f"📨 Webhook recebido - Action: {data.get('action', 'deploy')}")
        
        # Detectar se é request de inicialização de schema
        if data.get('action') == 'init-schema':
            log_message("🗄️ Detectado request de inicialização de schema")
            return execute_init_schema()
        
        return execute_deploy(data)
        
    except Exception as e:
        log_message(f"❌ Erro ao processar webhook: {str(e)}")
        return jsonify({
            'success': False,
            'message': f'Error: {str(e)}'
        }), 500

def execute_init_schema():
    """Executa apenas a inicialização do schema do banco de dados"""
    try:
        log_message("🚀 Iniciando inicialização de schema do banco de dados...")
        
        # Verificar se arquivo de schema existe
        schema_file = f'{REPO_PATH}/cora-api/schema-postgres.sql'
        
        if not os.path.exists(schema_file):
            log_message(f"⚠️  Arquivo de schema não encontrado em {schema_file}")
            log_message("💡 Tentando criar a partir do diretório alternativo...")
            # Tentar encontrar em outro local
            alt_schema = f'{REPO_PATH}/schema-postgres.sql'
            if os.path.exists(alt_schema):
                schema_file = alt_schema
                log_message(f"✅ Encontrado schema em {alt_schema}")
            else:
                return jsonify({
                    'success': False,
                    'message': f'Schema file not found'
                }), 404
        
        # Executar schema via docker exec
        log_message(f"🔄 Executando schema via docker exec no container postgres...")
        
        try:
            # Verificar se container postgres está rodando
            status_cmd = 'docker ps --filter "name=erp-postgres" --format "{{.Names}}"'
            container_name = subprocess.check_output(
                status_cmd, 
                shell=True, 
                text=True
            ).strip()
            
            if not container_name:
                log_message("❌ Container postgres (erp-postgres) não está rodando!")
                return jsonify({
                    'success': False,
                    'message': 'Postgres container not running'
                }), 500
            
            log_message(f"✅ Container postgres encontrado: {container_name}")
            
            # Executar psql com o schema
            psql_cmd = f"""
docker exec {container_name} psql -U renostter -d erp_db -f /opt/renostter-erp/cora-api/schema-postgres.sql 2>&1
            """
            
            output = subprocess.check_output(
                psql_cmd, 
                shell=True, 
                stderr=subprocess.STDOUT,
                timeout=120,
                text=True
            )
            
            log_message(f"✅ Schema executado com sucesso!")
            log_message(f"Output: {output[:1000]}")
            
            # Aguardar o backend se recuperar
            log_message("⏳ Aguardando backend se recuperar...")
            subprocess.run('sleep 5', shell=True)
            
            return jsonify({
                'success': True,
                'message': 'Schema initialization completed',
                'output': output[:1000],
                'timestamp': datetime.now().isoformat()
            }), 200
            
        except subprocess.TimeoutExpired:
            log_message("⏱️ Schema initialization timeout")
            return jsonify({
                'success': False,
                'message': 'Schema initialization timeout'
            }), 504
        except subprocess.CalledProcessError as e:
            log_message(f"❌ Schema initialization falhou: {e.output[:500]}")
            return jsonify({
                'success': False,
                'message': f'Schema initialization error',
                'error': e.output[:500]
            }), 500
        
    except Exception as e:
        log_message(f"❌ Erro na inicialização de schema: {str(e)}")
        return jsonify({
            'success': False,
            'message': f'Schema init error: {str(e)}'
        }), 500

def execute_deploy(data):
    """Executa o deployment completo"""
    try:
        log_message(f"🚀 Iniciando deployment")
        
        if not os.path.exists(REPO_PATH):
            log_message(f"❌ Repositório não encontrado em {REPO_PATH}")
            return jsonify({
                'success': False,
                'message': f'Repository path not found: {REPO_PATH}'
            }), 404
        
        commands = [
            ('Git Fetch', f'cd {REPO_PATH} && git fetch origin'),
            ('Git Reset', f'cd {REPO_PATH} && git reset --hard origin/main'),
            ('Docker Compose Up', f'cd {REPO_PATH} && docker-compose up -d'),
            ('Docker Compose Status', f'cd {REPO_PATH} && docker-compose ps'),
        ]
        
        results = []
        schema_initialized = False
        
        for name, cmd in commands:
            log_message(f"  ⏳ Executando: {name}")
            try:
                output = subprocess.check_output(
                    cmd, 
                    shell=True, 
                    stderr=subprocess.STDOUT,
                    timeout=120,
                    text=True
                )
                log_message(f"  ✅ {name} concluído")
                results.append({
                    'step': name,
                    'success': True,
                    'output': output[:500]
                })
            except subprocess.TimeoutExpired:
                log_message(f"  ⏱️ {name} timeout")
                results.append({
                    'step': name,
                    'success': False,
                    'error': 'Command timeout'
                })
                break
            except subprocess.CalledProcessError as e:
                log_message(f"  ❌ {name} falhou: {e.output[:200]}")
                results.append({
                    'step': name,
                    'success': False,
                    'error': e.output[:200]
                })
        
        # Verificar se schema precisa ser inicializado
        log_message("🔍 Verificando se schema precisa ser inicializado...")
        try:
            check_schema = f"""
docker exec erp-postgres psql -U renostter -d erp_db -c "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema='public';" 2>&1
            """
            output = subprocess.check_output(check_schema, shell=True, text=True, stderr=subprocess.STDOUT)
            
            if '0 row' in output or '(0 rows)' in output:
                log_message("📋 Schema não inicializado! Executando inicialização...")
                schema_result = execute_init_schema()
                if schema_result[1] == 200:
                    schema_initialized = True
                    log_message("✅ Schema inicializado com sucesso!")
            else:
                log_message("✅ Schema já inicializado")
                schema_initialized = True
        except Exception as e:
            log_message(f"⚠️  Não foi possível verificar schema: {str(e)}")
        
        log_message(f"✅ Deployment concluído")
        return jsonify({
            'success': True,
            'message': 'Deployment completed',
            'timestamp': datetime.now().isoformat(),
            'schema_initialized': schema_initialized,
            'steps': results
        }), 200
        
    except Exception as e:
        log_message(f"❌ Erro no deployment: {str(e)}")
        return jsonify({
            'success': False,
            'message': f'Deployment error: {str(e)}'
        }), 500

@app.route('/webhook/status', methods=['GET'])
def webhook_status():
    """Verificar status do último deployment"""
    try:
        if os.path.exists(LOG_FILE):
            with open(LOG_FILE, 'r') as f:
                lines = f.readlines()
                recent = ''.join(lines[-30:])
                return jsonify({
                    'status': 'ok',
                    'recent_logs': recent
                }), 200
        else:
            return jsonify({
                'status': 'ok',
                'message': 'No logs yet'
            }), 200
    except Exception as e:
        return jsonify({
            'status': 'error',
            'message': str(e)
        }), 500

if __name__ == '__main__':
    log_message("🚀 Webhook Deploy Server iniciando...")
    app.run(host='0.0.0.0', port=5000, debug=False)
