/**
 * db/ensureSchema.js — ajustes de schema que o servidor aplica sozinho ao subir.
 *
 * Por que existe: no modo Postgres o database.js nao cria nem altera tabelas
 * (so o modo SQLite fazia isso). Estes ajustes sao pequenos, idempotentes
 * (IF NOT EXISTS) e necessarios para as telas de Clientes e Chamados usarem o
 * banco. Rodar de novo nao muda nada; nenhum dado e apagado.
 */
const STATEMENTS = [
    // Clientes: colunas que o codigo ja usa (busca, cotacoes, equipamentos) e
    // que a tabela de producao nao tinha, mais os dados extras da tela.
    `ALTER TABLE clientes ADD COLUMN IF NOT EXISTS fantasia TEXT`,
    `ALTER TABLE clientes ADD COLUMN IF NOT EXISTS cnpj_cpf TEXT`,
    `ALTER TABLE clientes ADD COLUMN IF NOT EXISTS celular TEXT`,
    `ALTER TABLE clientes ADD COLUMN IF NOT EXISTS status TEXT DEFAULT 'ativo'`,
    `ALTER TABLE clientes ADD COLUMN IF NOT EXISTS dados_json TEXT`,
    `ALTER TABLE clientes ADD COLUMN IF NOT EXISTS updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP`,
    // Endereco: o portal do cliente (middleware/portalAuth.js) ja le estas colunas.
    `ALTER TABLE clientes ADD COLUMN IF NOT EXISTS endereco TEXT`,
    `ALTER TABLE clientes ADD COLUMN IF NOT EXISTS cidade TEXT`,
    `ALTER TABLE clientes ADD COLUMN IF NOT EXISTS estado TEXT`,
    `ALTER TABLE clientes ADD COLUMN IF NOT EXISTS cep TEXT`,
    // CRM comercial (DeskcommCRM): vínculo do cliente com o contato do CRM e entregas do webhook já processadas
    `ALTER TABLE clientes ADD COLUMN IF NOT EXISTS crm_contato_id TEXT`,
    `CREATE INDEX IF NOT EXISTS idx_clientes_crm_contato ON clientes(tenant_id, crm_contato_id)`,
    // Avisos push no navegador: um registro por aparelho (endpoint) do usuário
    `CREATE TABLE IF NOT EXISTS push_inscricoes (
        id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL DEFAULT 'tnt_default',
        usuario_id TEXT NOT NULL,
        endpoint TEXT NOT NULL,
        p256dh TEXT NOT NULL,
        auth TEXT NOT NULL,
        user_agent TEXT,
        falhas INTEGER DEFAULT 0,
        criado_em TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        ultimo_envio_em TIMESTAMP
    )`,
    `CREATE INDEX IF NOT EXISTS idx_push_usuario ON push_inscricoes(usuario_id)`,
    // Modo campo: ações feitas sem sinal chegam em lote; o uid evita gravar duas vezes se o aparelho reenviar
    `CREATE TABLE IF NOT EXISTS campo_acoes (
        uid TEXT NOT NULL,
        usuario_id TEXT NOT NULL,
        tenant_id TEXT NOT NULL DEFAULT 'tnt_default',
        tipo TEXT,
        chamado_id TEXT,
        resultado TEXT,
        criado_em TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (usuario_id, uid)
    )`,
    `CREATE TABLE IF NOT EXISTS crm_webhook_entregas (
        delivery_id TEXT PRIMARY KEY,
        evento TEXT,
        tenant_id TEXT NOT NULL DEFAULT 'tnt_default',
        resultado TEXT,
        cliente_id TEXT,
        erro TEXT,
        recebido_em TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        processado_em TIMESTAMP
    )`,
    // Chamados: dados extras da tela (SLA, checklists, apontamentos...) e a
    // coluna "deleted" que o app mobile do tecnico ja consulta.
    `ALTER TABLE chamados ADD COLUMN IF NOT EXISTS dados_json TEXT`,
    `ALTER TABLE chamados ADD COLUMN IF NOT EXISTS numero TEXT`,
    `ALTER TABLE chamados ADD COLUMN IF NOT EXISTS chamado_original_id TEXT`,
    `ALTER TABLE chamados ADD COLUMN IF NOT EXISTS deleted INTEGER DEFAULT 0`,
    // Comentarios dos chamados (antes ficavam so no navegador).
    `CREATE TABLE IF NOT EXISTS chamado_comentarios (
        id TEXT PRIMARY KEY,
        chamado_id TEXT NOT NULL,
        autor_id TEXT,
        autor_nome TEXT,
        autor_papel TEXT,
        texto TEXT,
        interno INTEGER DEFAULT 0,
        dados_json TEXT,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        tenant_id TEXT DEFAULT 'tnt_default'
    )`,
    `CREATE INDEX IF NOT EXISTS idx_chamado_comentarios_chamado ON chamado_comentarios(chamado_id)`,
    // Primeiro acesso / politica de senha: troca obrigatoria e historico
    // (impede reutilizar as 5 ultimas senhas). Usuarios existentes ficam com 0.
    `ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS must_change_password INTEGER DEFAULT 0`,
    `ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS password_changed_at TIMESTAMP`,
    // Lixeira de usuários: exclusão reversível (área "Usuários excluídos", só Super Admin)
    `ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS excluido_em TIMESTAMP`,
    `ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS excluido_por TEXT`,
    `CREATE TABLE IF NOT EXISTS password_history (
        id SERIAL PRIMARY KEY,
        usuario_id TEXT NOT NULL,
        password_hash TEXT NOT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )`,
    `CREATE INDEX IF NOT EXISTS idx_password_history_usuario ON password_history(usuario_id, created_at)`,
    // E-mails/login salvos com espaço ou maiúscula impediam o login ("usuário não encontrado").
    // Normaliza, exceto se isso criar duplicidade com outro usuário.
    `UPDATE usuarios SET email = LOWER(TRIM(email)), username = LOWER(TRIM(COALESCE(username, email)))
        WHERE email IS NOT NULL
          AND (email <> LOWER(TRIM(email)) OR username IS NULL OR username <> LOWER(TRIM(username)))
          AND NOT EXISTS (SELECT 1 FROM usuarios o WHERE o.id <> usuarios.id AND LOWER(TRIM(o.email)) = LOWER(TRIM(usuarios.email)))`,
    // Empresa padrao. Sem esta linha o tenantContext responde
    // "Tenant não encontrado: tnt_default" (404) para TODA rota autenticada da
    // API. O modo SQLite ja criava esta linha no database.js; o Postgres nao.
    `INSERT INTO tenants (id, slug, nome, plano, status)
        VALUES ('tnt_default', 'default', 'Renostter (Padrão)', 'enterprise', 'ativo')
        ON CONFLICT DO NOTHING`,
    // ── Módulo de RH (Fase 1: recrutamento) — spec docs/superpowers/specs/2026-10-31-modulo-rh-design.md
    `CREATE TABLE IF NOT EXISTS rh_vagas (
        id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL DEFAULT 'tnt_default',
        titulo TEXT NOT NULL,
        descricao TEXT NOT NULL,
        requisitos TEXT,
        beneficios TEXT,
        area TEXT,
        local TEXT,
        modalidade TEXT DEFAULT 'presencial',
        tipo_contrato TEXT NOT NULL,
        salario_tipo TEXT DEFAULT 'a_combinar',
        salario_valor TEXT,
        quantidade INTEGER DEFAULT 1,
        gestor_id TEXT,
        situacao TEXT NOT NULL DEFAULT 'rascunho',
        motivo_ajuste TEXT,
        aprovada_por TEXT,
        aprovada_em TIMESTAMP,
        publicada_em TIMESTAMP,
        encerrada_em TIMESTAMP,
        expira_em DATE,
        criada_por TEXT,
        origem_ref TEXT,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )`,
    `CREATE INDEX IF NOT EXISTS idx_rh_vagas_situacao ON rh_vagas(tenant_id, situacao)`,
    `CREATE INDEX IF NOT EXISTS idx_rh_vagas_gestor ON rh_vagas(gestor_id)`,
    // importação do site (exportar_para_erp): a mesma origem não vira duas vagas
    `CREATE UNIQUE INDEX IF NOT EXISTS ux_rh_vagas_origem_ref ON rh_vagas(tenant_id, origem_ref) WHERE origem_ref IS NOT NULL`,
    `CREATE TABLE IF NOT EXISTS rh_candidatos (
        id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL DEFAULT 'tnt_default',
        nome TEXT NOT NULL,
        email TEXT NOT NULL,
        telefone TEXT,
        cidade TEXT,
        linkedin TEXT,
        banco_talentos INTEGER DEFAULT 0,
        consentimento_em TIMESTAMP,
        consentimento_versao TEXT,
        reter_ate TIMESTAMP,
        anonimizado_em TIMESTAMP,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        UNIQUE (tenant_id, email)
    )`,
    `CREATE TABLE IF NOT EXISTS rh_candidaturas (
        id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL DEFAULT 'tnt_default',
        vaga_id TEXT NOT NULL REFERENCES rh_vagas(id) ON DELETE CASCADE,
        candidato_id TEXT NOT NULL REFERENCES rh_candidatos(id) ON DELETE CASCADE,
        etapa TEXT NOT NULL DEFAULT 'recebido',
        etapa_desde TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        nota_aderencia REAL,
        mensagem TEXT,
        curriculo_arquivo_id TEXT,
        curriculo_texto TEXT,
        origem TEXT DEFAULT 'manual',
        origem_ref TEXT,
        idempotency_key TEXT UNIQUE,
        motivo_reprovacao TEXT,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        UNIQUE (vaga_id, candidato_id)
    )`,
    `CREATE INDEX IF NOT EXISTS idx_rh_candidaturas_vaga ON rh_candidaturas(vaga_id, etapa)`,
    `CREATE TABLE IF NOT EXISTS rh_eventos (
        id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL DEFAULT 'tnt_default',
        candidatura_id TEXT NOT NULL REFERENCES rh_candidaturas(id) ON DELETE CASCADE,
        tipo TEXT NOT NULL,
        etapa_de TEXT,
        etapa_para TEXT,
        texto TEXT,
        nota INTEGER,
        entrevista_em TIMESTAMP,
        entrevista_local TEXT,
        entrevistador_id TEXT,
        autor_id TEXT,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )`,
    `CREATE INDEX IF NOT EXISTS idx_rh_eventos_candidatura ON rh_eventos(candidatura_id, created_at)`,
    `CREATE TABLE IF NOT EXISTS rh_arquivos (
        id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL DEFAULT 'tnt_default',
        dono_tipo TEXT NOT NULL,
        dono_id TEXT NOT NULL,
        categoria TEXT NOT NULL,
        nome_original TEXT,
        caminho TEXT NOT NULL,
        mime TEXT NOT NULL,
        tamanho INTEGER NOT NULL,
        sha256 TEXT NOT NULL,
        enviado_por TEXT,
        removido_em TIMESTAMP,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )`,
    `CREATE INDEX IF NOT EXISTS idx_rh_arquivos_dono ON rh_arquivos(dono_tipo, dono_id)`,
    // RH Fase 3 — colaboradores (CPF e salário só cifrados: crypto.js)
    `CREATE TABLE IF NOT EXISTS rh_colaboradores (
        id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL DEFAULT 'tnt_default',
        nome TEXT NOT NULL,
        cpf_cifrado TEXT,
        cpf_final TEXT,
        email TEXT,
        telefone TEXT,
        cargo TEXT,
        area TEXT,
        tipo_contrato TEXT NOT NULL,
        admissao DATE,
        desligamento DATE,
        motivo_desligamento TEXT,
        gestor_id TEXT,
        situacao TEXT NOT NULL DEFAULT 'em_admissao',
        usuario_id TEXT UNIQUE,
        perfil_erp TEXT DEFAULT 'nenhum',
        candidatura_id TEXT UNIQUE,
        salario_cifrado TEXT,
        criado_por TEXT,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )`,
    `CREATE INDEX IF NOT EXISTS idx_rh_colab_situacao ON rh_colaboradores(tenant_id, situacao)`,
    `CREATE INDEX IF NOT EXISTS idx_rh_colab_gestor ON rh_colaboradores(gestor_id)`,
    // dados para o contrato CLT/PJ (RG, PIS e CTPS cifrados como o CPF)
    `ALTER TABLE rh_colaboradores ADD COLUMN IF NOT EXISTS rg_cifrado TEXT`,
    `ALTER TABLE rh_colaboradores ADD COLUMN IF NOT EXISTS pis_cifrado TEXT`,
    `ALTER TABLE rh_colaboradores ADD COLUMN IF NOT EXISTS ctps_cifrado TEXT`,
    `ALTER TABLE rh_colaboradores ADD COLUMN IF NOT EXISTS nacionalidade TEXT`,
    `ALTER TABLE rh_colaboradores ADD COLUMN IF NOT EXISTS estado_civil TEXT`,
    `ALTER TABLE rh_colaboradores ADD COLUMN IF NOT EXISTS endereco TEXT`,
    // dados específicos do tipo de contrato (estágio: instituição, curso, seguro…; PJ/Freelancer: escopo, prazo…), JSON
    `ALTER TABLE rh_colaboradores ADD COLUMN IF NOT EXISTS contrato_extras TEXT`,
    // RH Fase 4 — certificações com vencimento e marcos de alerta
    `CREATE TABLE IF NOT EXISTS rh_certificacoes (
        id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL DEFAULT 'tnt_default',
        colaborador_id TEXT NOT NULL REFERENCES rh_colaboradores(id) ON DELETE CASCADE,
        tipo TEXT NOT NULL,
        nome_outro TEXT,
        numero TEXT,
        emitida_em DATE,
        valida_ate DATE,
        arquivo_id TEXT,
        alerta_30_em TIMESTAMP,
        alerta_7_em TIMESTAMP,
        alerta_0_em TIMESTAMP,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )`,
    `CREATE INDEX IF NOT EXISTS idx_rh_cert_colab ON rh_certificacoes(colaborador_id)`,
    `CREATE INDEX IF NOT EXISTS idx_rh_cert_validade ON rh_certificacoes(tenant_id, valida_ate)`,
    // RH Fase 3b — contratos (Autentique) e fila de eventos para o n8n
    `CREATE TABLE IF NOT EXISTS rh_contratos (
        id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL DEFAULT 'tnt_default',
        colaborador_id TEXT NOT NULL,
        candidatura_id TEXT,
        template_slug TEXT NOT NULL,
        tipo TEXT NOT NULL,
        situacao TEXT NOT NULL DEFAULT 'rascunho',
        pdf_arquivo_id TEXT,
        assinado_arquivo_id TEXT,
        autentique_id TEXT UNIQUE,
        autentique_link TEXT,
        enviado_em TIMESTAMP,
        assinado_em TIMESTAMP,
        aprovado_por TEXT,
        ultimo_lembrete_em TIMESTAMP,
        erro TEXT,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )`,
    `CREATE INDEX IF NOT EXISTS idx_rh_contratos_colab ON rh_contratos(colaborador_id)`,
    // Fase 3c — texto editável por contrato (campos automáticos {{...}}) e termo aditivo
    `ALTER TABLE rh_contratos ADD COLUMN IF NOT EXISTS html_personalizado TEXT`,
    `ALTER TABLE rh_contratos ADD COLUMN IF NOT EXISTS texto_editado_por TEXT`,
    `ALTER TABLE rh_contratos ADD COLUMN IF NOT EXISTS texto_editado_em TIMESTAMP`,
    `ALTER TABLE rh_contratos ADD COLUMN IF NOT EXISTS origem_id TEXT`,
    `ALTER TABLE rh_contratos ADD COLUMN IF NOT EXISTS aditivo_numero INTEGER`,
    // aditivos que não valeram (cancelados antes desta regra): PDF não assinado sai da ficha
    `UPDATE rh_arquivos SET removido_em = CURRENT_TIMESTAMP WHERE removido_em IS NULL AND id IN (SELECT pdf_arquivo_id FROM rh_contratos
        WHERE tipo = 'aditivo' AND situacao IN ('cancelado', 'recusado', 'expirado') AND pdf_arquivo_id IS NOT NULL)`,
    // dados do contrato assinado que mudaram na ficha (JSON [{campo, em}]): pedem termo aditivo
    `ALTER TABLE rh_colaboradores ADD COLUMN IF NOT EXISTS contrato_pendencias TEXT`,
    `CREATE UNIQUE INDEX IF NOT EXISTS idx_rh_contratos_aberto ON rh_contratos(colaborador_id) WHERE situacao IN ('rascunho', 'aguardando_aprovacao', 'enviando', 'enviado')`,
    `CREATE TABLE IF NOT EXISTS rh_eventos_saida (
        id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL DEFAULT 'tnt_default',
        tipo TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        tentativas INTEGER DEFAULT 0,
        proxima_tentativa_em TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        entregue_em TIMESTAMP,
        erro TEXT,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )`,
    `CREATE INDEX IF NOT EXISTS idx_rh_eventos_saida_pendentes ON rh_eventos_saida(entregue_em, proxima_tentativa_em)`,
    // Multiempresa (item 10): tabela de vínculo usuário ↔ empresa. Sem ela o login
    // avisa "relation tenant_users does not exist" e o vínculo abaixo falha.
    `CREATE TABLE IF NOT EXISTS tenant_users (
        id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
        usuario_id TEXT NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
        role TEXT DEFAULT 'user',
        ativo INTEGER DEFAULT 1,
        convidado_por TEXT,
        convidado_em TIMESTAMP,
        aceito_em TIMESTAMP,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        UNIQUE (tenant_id, usuario_id)
    )`,
    `CREATE INDEX IF NOT EXISTS idx_tenant_users_user ON tenant_users(usuario_id, ativo)`,
    // Contratos, fase 1: tipos, catalogo de servicos, clausulas e versoes de modelo
    // (cadastros na tela Contratos > Configuracoes; antes eram listas fixas no codigo).
    `CREATE TABLE IF NOT EXISTS contrato_tipos (
        id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL DEFAULT 'tnt_default',
        slug TEXT NOT NULL,
        nome TEXT NOT NULL,
        descricao TEXT,
        template_slug TEXT,
        valor_padrao REAL,
        sla_resposta_horas INTEGER DEFAULT 24,
        sla_resolucao_horas INTEGER DEFAULT 72,
        frequencias TEXT,
        vigencia_meses INTEGER DEFAULT 12,
        renovacao_automatica INTEGER DEFAULT 1,
        assinatura TEXT DEFAULT 'autentique',
        ativo INTEGER DEFAULT 1,
        ordem INTEGER DEFAULT 0,
        atualizado_por TEXT,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        UNIQUE (tenant_id, slug)
    )`,
    `CREATE TABLE IF NOT EXISTS contrato_servicos (
        id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL DEFAULT 'tnt_default',
        slug TEXT NOT NULL,
        nome TEXT NOT NULL,
        descricao TEXT,
        unidade TEXT DEFAULT 'unidade',
        preco_base REAL,
        desconto_max_pct REAL DEFAULT 10,
        periodicidade TEXT,
        ativo INTEGER DEFAULT 1,
        ordem INTEGER DEFAULT 0,
        atualizado_por TEXT,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        UNIQUE (tenant_id, slug)
    )`,
    `CREATE TABLE IF NOT EXISTS contrato_clausulas (
        id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL DEFAULT 'tnt_default',
        slug TEXT NOT NULL,
        titulo TEXT NOT NULL,
        categoria TEXT DEFAULT 'geral',
        texto_html TEXT NOT NULL,
        obrigatoria INTEGER DEFAULT 0,
        versao INTEGER DEFAULT 1,
        ativo INTEGER DEFAULT 1,
        ordem INTEGER DEFAULT 0,
        atualizado_por TEXT,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        UNIQUE (tenant_id, slug)
    )`,
    `CREATE TABLE IF NOT EXISTS contract_template_versoes (
        id TEXT PRIMARY KEY,
        template_id TEXT NOT NULL,
        versao INTEGER NOT NULL,
        html_content TEXT NOT NULL,
        estado TEXT NOT NULL DEFAULT 'rascunho',
        observacao TEXT,
        criado_por TEXT,
        criado_por_nome TEXT,
        criado_em TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        aprovado_por TEXT,
        aprovado_por_nome TEXT,
        aprovado_em TIMESTAMP,
        UNIQUE (template_id, versao)
    )`,
    `CREATE INDEX IF NOT EXISTS idx_template_versoes_tpl ON contract_template_versoes(template_id, estado)`,
    // Contrato guarda o modelo e a versao usados, e os itens do catalogo
    `ALTER TABLE contratos ADD COLUMN IF NOT EXISTS servicos_json TEXT`,
    `ALTER TABLE contratos ADD COLUMN IF NOT EXISTS itens_json TEXT`,
    `ALTER TABLE contratos ADD COLUMN IF NOT EXISTS template_id TEXT`,
    `ALTER TABLE contratos ADD COLUMN IF NOT EXISTS template_versao INTEGER`,
    // Contratos, fase 2 (esteira): de onde veio o rascunho, por que precisa de aprovacao, historico
    `ALTER TABLE contratos ADD COLUMN IF NOT EXISTS origem TEXT`,
    `ALTER TABLE contratos ADD COLUMN IF NOT EXISTS origem_id TEXT`,
    `ALTER TABLE contratos ADD COLUMN IF NOT EXISTS aprovacao_json TEXT`,
    `ALTER TABLE contratos ADD COLUMN IF NOT EXISTS tenant_id TEXT DEFAULT 'tnt_default'`,
    `CREATE UNIQUE INDEX IF NOT EXISTS uq_contratos_origem ON contratos (tenant_id, origem, origem_id) WHERE origem_id IS NOT NULL`,
    `CREATE TABLE IF NOT EXISTS contrato_eventos (
        id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL DEFAULT 'tnt_default',
        contrato_id TEXT NOT NULL,
        tipo TEXT NOT NULL,
        de_status TEXT,
        para_status TEXT,
        usuario_id TEXT,
        usuario_nome TEXT,
        nota TEXT,
        dados_json TEXT,
        criado_em TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )`,
    `CREATE INDEX IF NOT EXISTS idx_contrato_eventos_contrato ON contrato_eventos(contrato_id, criado_em)`,
    // Contratos, fase 3: envio ao cliente, aceite no portal e assinatura na Autentique
    `ALTER TABLE contratos ADD COLUMN IF NOT EXISTS enviado_em TIMESTAMP`,
    `ALTER TABLE contratos ADD COLUMN IF NOT EXISTS enviado_para TEXT`,
    `ALTER TABLE contratos ADD COLUMN IF NOT EXISTS aceite_json TEXT`,
    `ALTER TABLE contratos ADD COLUMN IF NOT EXISTS autentique_document_id TEXT`,
    `ALTER TABLE contratos ADD COLUMN IF NOT EXISTS autentique_link_cliente TEXT`,
    `ALTER TABLE contratos ADD COLUMN IF NOT EXISTS autentique_criado_em TIMESTAMP`,
    `ALTER TABLE contratos ADD COLUMN IF NOT EXISTS assinado_em TIMESTAMP`,
    `ALTER TABLE contratos ADD COLUMN IF NOT EXISTS assinatura_erro TEXT`,
    `ALTER TABLE contratos ADD COLUMN IF NOT EXISTS assinatura_modo TEXT`,
    `ALTER TABLE contratos ADD COLUMN IF NOT EXISTS assinatura_documento_id TEXT`,
    `ALTER TABLE contratos ADD COLUMN IF NOT EXISTS assinatura_prazo_dias INTEGER`,
    `CREATE INDEX IF NOT EXISTS idx_contratos_autentique ON contratos(autentique_document_id)`,
    `CREATE TABLE IF NOT EXISTS contrato_documentos (
        id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL DEFAULT 'tnt_default',
        contrato_id TEXT NOT NULL,
        tipo TEXT NOT NULL,
        nome TEXT,
        tamanho INTEGER,
        sha256 TEXT,
        conteudo_base64 TEXT NOT NULL,
        criado_em TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )`,
    `CREATE INDEX IF NOT EXISTS idx_contrato_documentos ON contrato_documentos(contrato_id, tipo)`,
    // IA do ERP: registro de cada chamada (sem o texto enviado)
    `CREATE TABLE IF NOT EXISTS ia_uso (
        id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL DEFAULT 'tnt_default',
        tarefa TEXT NOT NULL,
        usuario_id TEXT,
        modelo TEXT,
        ok INTEGER NOT NULL DEFAULT 0,
        ms INTEGER,
        tokens_entrada INTEGER,
        tokens_saida INTEGER,
        mascarados INTEGER DEFAULT 0,
        erro TEXT,
        criado_em TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )`,
    `CREATE INDEX IF NOT EXISTS idx_ia_uso_usuario ON ia_uso(usuario_id, criado_em)`,
    `CREATE INDEX IF NOT EXISTS idx_ia_uso_data ON ia_uso(criado_em)`,
    // IA-1: sugestões guardadas (classificação e resumo de chamados); quem aplica é a pessoa
    `CREATE TABLE IF NOT EXISTS ia_sugestoes (
        id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL DEFAULT 'tnt_default',
        entidade TEXT NOT NULL,
        entidade_id TEXT NOT NULL,
        tarefa TEXT NOT NULL,
        dados_json TEXT NOT NULL,
        modelo TEXT,
        usuario_id TEXT,
        criado_em TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )`,
    `CREATE INDEX IF NOT EXISTS idx_ia_sugestoes_entidade ON ia_sugestoes(entidade, entidade_id, criado_em)`,
    // IA-2: resumo do contrato em linguagem simples (aprovado por Admin antes de aparecer no portal)
    `ALTER TABLE contratos ADD COLUMN IF NOT EXISTS resumo_cliente_json TEXT`,
    `ALTER TABLE contratos ADD COLUMN IF NOT EXISTS resumo_aprovado_em TIMESTAMP`,
    `ALTER TABLE contratos ADD COLUMN IF NOT EXISTS resumo_aprovado_por TEXT`,
    // Contratos, fase 4: aditivos, renovações, reajuste anual e pedidos do portal
    `ALTER TABLE contratos ADD COLUMN IF NOT EXISTS reajuste_base_em DATE`,
    `CREATE TABLE IF NOT EXISTS contrato_alteracoes (
        id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL DEFAULT 'tnt_default',
        contrato_id TEXT NOT NULL,
        numero INTEGER,
        tipo TEXT NOT NULL,
        status TEXT NOT NULL,
        titulo TEXT,
        descricao TEXT,
        dados_json TEXT,
        vigencia_em DATE,
        pedido_id TEXT,
        criado_por TEXT,
        criado_por_nome TEXT,
        aprovado_por TEXT,
        aprovado_por_nome TEXT,
        aprovado_em TIMESTAMP,
        enviado_em TIMESTAMP,
        enviado_para TEXT,
        documento_id TEXT,
        sha256 TEXT,
        aceite_json TEXT,
        motivo TEXT,
        aplicado_em TIMESTAMP,
        criado_em TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        atualizado_em TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )`,
    `CREATE INDEX IF NOT EXISTS idx_contrato_alteracoes_contrato ON contrato_alteracoes(contrato_id, criado_em)`,
    `CREATE INDEX IF NOT EXISTS idx_contrato_alteracoes_status ON contrato_alteracoes(status, vigencia_em)`,
    `CREATE TABLE IF NOT EXISTS contrato_pedidos (
        id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL DEFAULT 'tnt_default',
        cliente_id TEXT NOT NULL,
        contrato_id TEXT,
        portal_user_id TEXT,
        servico TEXT,
        servico_nome TEXT,
        descricao TEXT,
        status TEXT NOT NULL DEFAULT 'novo',
        resposta TEXT,
        alteracao_id TEXT,
        criado_em TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        atualizado_em TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )`,
    `CREATE INDEX IF NOT EXISTS idx_contrato_pedidos_cliente ON contrato_pedidos(cliente_id, status)`,
    // Fase 5a: cobrança automática do contrato + Asaas (link de pagamento, forma, parcelas, valor líquido, assinatura no cartão)
    `ALTER TABLE contratos ADD COLUMN IF NOT EXISTS cobranca_gateway TEXT`,
    `ALTER TABLE contratos ADD COLUMN IF NOT EXISTS cobranca_forma TEXT`,
    `ALTER TABLE contratos ADD COLUMN IF NOT EXISTS cobranca_dia INTEGER`,
    `ALTER TABLE contratos ADD COLUMN IF NOT EXISTS cobranca_status TEXT`,
    `ALTER TABLE contratos ADD COLUMN IF NOT EXISTS cobranca_assinatura_id TEXT`,
    `ALTER TABLE contratos ADD COLUMN IF NOT EXISTS cobranca_ativada_em TIMESTAMP`,
    `ALTER TABLE clientes ADD COLUMN IF NOT EXISTS asaas_customer_id TEXT`,
    `ALTER TABLE cobrancas ADD COLUMN IF NOT EXISTS link_pagamento TEXT`,
    `ALTER TABLE cobrancas ADD COLUMN IF NOT EXISTS forma_pagamento TEXT`,
    `ALTER TABLE cobrancas ADD COLUMN IF NOT EXISTS parcelas INTEGER DEFAULT 1`,
    `ALTER TABLE cobrancas ADD COLUMN IF NOT EXISTS valor_liquido NUMERIC(12, 2)`,
    `ALTER TABLE webhooks_recebidos ADD COLUMN IF NOT EXISTS evento_id TEXT`,
    `CREATE UNIQUE INDEX IF NOT EXISTS idx_webhooks_recebidos_evento ON webhooks_recebidos(evento_id) WHERE evento_id IS NOT NULL`,
    `CREATE INDEX IF NOT EXISTS idx_cobrancas_gateway_invoice ON cobrancas(gateway_provider, gateway_invoice_id)`,
    // Fase 5b: visitas preventivas/PMOC do contrato, SLA dos chamados em horário comercial, avisos ao CRM
    `ALTER TABLE contratos ADD COLUMN IF NOT EXISTS visitas_frequencia TEXT`,
    `ALTER TABLE contratos ADD COLUMN IF NOT EXISTS visitas_dia INTEGER`,
    `CREATE TABLE IF NOT EXISTS contrato_visitas (
        id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL DEFAULT 'tnt_default',
        contrato_id TEXT NOT NULL,
        cliente_id TEXT,
        data_prevista DATE NOT NULL,
        frequencia TEXT,
        equipamentos_json TEXT,
        status TEXT NOT NULL DEFAULT 'agendada',
        chamado_id TEXT,
        realizada_em TIMESTAMP,
        motivo TEXT,
        criado_em TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )`,
    `CREATE INDEX IF NOT EXISTS idx_contrato_visitas_contrato ON contrato_visitas(contrato_id, data_prevista)`,
    `CREATE INDEX IF NOT EXISTS idx_contrato_visitas_status ON contrato_visitas(status, data_prevista)`,
    `ALTER TABLE chamados ADD COLUMN IF NOT EXISTS sla_contrato_id TEXT`,
    `ALTER TABLE chamados ADD COLUMN IF NOT EXISTS sla_resposta_horas NUMERIC(8, 2)`,
    `ALTER TABLE chamados ADD COLUMN IF NOT EXISTS sla_solucao_horas NUMERIC(8, 2)`,
    `ALTER TABLE chamados ADD COLUMN IF NOT EXISTS sla_resposta_ate TIMESTAMP`,
    `ALTER TABLE chamados ADD COLUMN IF NOT EXISTS sla_solucao_ate TIMESTAMP`,
    `ALTER TABLE chamados ADD COLUMN IF NOT EXISTS sla_respondido_em TIMESTAMP`,
    `ALTER TABLE chamados ADD COLUMN IF NOT EXISTS sla_resolvido_em TIMESTAMP`,
    // App mobile (/api/mobile): versão do chamado para resolver conflito de edição offline
    `ALTER TABLE chamados ADD COLUMN IF NOT EXISTS version INTEGER DEFAULT 1`,
    // Custo/hora e jornada por técnico (services/custoTecnico.js): opcionais na ficha do RH
    `ALTER TABLE rh_colaboradores ADD COLUMN IF NOT EXISTS jornada_horas_dia NUMERIC(4,1)`,
    `ALTER TABLE rh_colaboradores ADD COLUMN IF NOT EXISTS custo_extra_mensal NUMERIC(12,2)`,
    `ALTER TABLE rh_colaboradores ADD COLUMN IF NOT EXISTS custo_hora_fixo NUMERIC(10,2)`,
    // Configurações do sistema editadas na tela (services/configSistema.js); segredo=1 → valor criptografado
    `CREATE TABLE IF NOT EXISTS config_sistema (
        chave TEXT PRIMARY KEY,
        valor TEXT NOT NULL,
        segredo INTEGER NOT NULL DEFAULT 0,
        atualizado_em TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        atualizado_por TEXT
    )`,
    // Pergunte ao ERP (Fase 2): problemas achados pelas verificações automáticas (services/problemas.js)
    `CREATE TABLE IF NOT EXISTS problemas (
        id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL DEFAULT 'tnt_default',
        verificacao TEXT NOT NULL,
        registro_tipo TEXT NOT NULL,
        registro_id TEXT NOT NULL,
        area TEXT,
        titulo TEXT NOT NULL,
        detalhe TEXT,
        gravidade TEXT NOT NULL,
        impacto_valor NUMERIC(12, 2),
        link TEXT,
        dados_json TEXT,
        status TEXT NOT NULL DEFAULT 'aberto',
        aberto_em TIMESTAMP NOT NULL,
        visto_em TIMESTAMP NOT NULL,
        resolvido_em TIMESTAMP,
        ignorado_ate TIMESTAMP,
        alertado_em TIMESTAMP,
        vezes INTEGER DEFAULT 1,
        explicacao TEXT,
        explicado_em TIMESTAMP,
        UNIQUE (tenant_id, verificacao, registro_id)
    )`,
    `CREATE INDEX IF NOT EXISTS idx_problemas_status ON problemas(tenant_id, status)`,
    `ALTER TABLE chamados ADD COLUMN IF NOT EXISTS sla_estado TEXT`,
    `ALTER TABLE chamados ADD COLUMN IF NOT EXISTS sla_resposta_resultado TEXT`,
    `ALTER TABLE chamados ADD COLUMN IF NOT EXISTS sla_solucao_resultado TEXT`,
    `ALTER TABLE chamados ADD COLUMN IF NOT EXISTS sla_alertas TEXT`,
    `ALTER TABLE chamados ADD COLUMN IF NOT EXISTS sla_tolerancia_horas NUMERIC(8, 2)`,
    // Onda 3: agenda e capacidade dos técnicos (services/agenda.js)
    `CREATE TABLE IF NOT EXISTS agenda_tecnico (
        id TEXT PRIMARY KEY, tenant_id TEXT DEFAULT 'tnt_default', tecnico_id TEXT NOT NULL, chamado_id TEXT, visita_id TEXT,
        tipo TEXT NOT NULL DEFAULT 'atendimento', titulo TEXT, inicio TIMESTAMPTZ NOT NULL, fim TIMESTAMPTZ NOT NULL,
        status TEXT NOT NULL DEFAULT 'agendado', observacao TEXT, check_in_em TIMESTAMPTZ, check_out_em TIMESTAMPTZ, horas_trabalhadas NUMERIC(8, 2),
        criado_por TEXT, criado_em TIMESTAMPTZ DEFAULT NOW(), atualizado_em TIMESTAMPTZ DEFAULT NOW()
    )`,
    `CREATE INDEX IF NOT EXISTS idx_agenda_tecnico_periodo ON agenda_tecnico(tecnico_id, inicio, fim)`,
    `CREATE INDEX IF NOT EXISTS idx_agenda_tecnico_chamado ON agenda_tecnico(chamado_id)`,
    // Onda 3: mensagens ao cliente por e-mail e WhatsApp (services/mensagens.js)
    `CREATE TABLE IF NOT EXISTS mensagens_saida (
        id TEXT PRIMARY KEY, tenant_id TEXT DEFAULT 'tnt_default', cliente_id TEXT, canal TEXT NOT NULL, modelo TEXT NOT NULL,
        destino TEXT, referencia TEXT NOT NULL, conteudo TEXT, parametros_json TEXT, status TEXT NOT NULL DEFAULT 'pendente',
        tentativas INTEGER DEFAULT 0, erro TEXT, externo_id TEXT, proxima_em TIMESTAMPTZ, enviado_em TIMESTAMPTZ,
        criado_em TIMESTAMPTZ DEFAULT NOW(), atualizado_em TIMESTAMPTZ
    )`,
    `CREATE UNIQUE INDEX IF NOT EXISTS ux_mensagens_saida_ref ON mensagens_saida(referencia, canal)`,
    `CREATE INDEX IF NOT EXISTS idx_mensagens_saida_fila ON mensagens_saida(canal, status, proxima_em)`,
    `CREATE INDEX IF NOT EXISTS idx_mensagens_saida_externo ON mensagens_saida(externo_id) WHERE externo_id IS NOT NULL`,
    `ALTER TABLE clientes ADD COLUMN IF NOT EXISTS whatsapp_autorizado SMALLINT DEFAULT 0`,
    `ALTER TABLE clientes ADD COLUMN IF NOT EXISTS whatsapp_autorizado_em TIMESTAMP`,
    `ALTER TABLE clientes ADD COLUMN IF NOT EXISTS whatsapp_autorizado_por TEXT`,
    `ALTER TABLE clientes ADD COLUMN IF NOT EXISTS celular TEXT`,
    // Onda 2: NFS-e pelo Asaas (services/financeiro/nfse.js)
    `CREATE TABLE IF NOT EXISTS notas_fiscais (
        id TEXT PRIMARY KEY, tenant_id TEXT DEFAULT 'tnt_default', cobranca_id TEXT NOT NULL, contrato_id TEXT, cliente_id TEXT,
        asaas_invoice_id TEXT, status TEXT NOT NULL, numero TEXT, pdf_url TEXT, xml_url TEXT, valor NUMERIC(12, 2), erro TEXT,
        tentativa_auto SMALLINT DEFAULT 0, criado_por TEXT, emitida_em TIMESTAMP,
        criado_em TIMESTAMP DEFAULT CURRENT_TIMESTAMP, atualizado_em TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )`,
    `CREATE INDEX IF NOT EXISTS idx_notas_fiscais_cobranca ON notas_fiscais(cobranca_id, criado_em)`,
    `CREATE UNIQUE INDEX IF NOT EXISTS ux_notas_fiscais_asaas ON notas_fiscais(asaas_invoice_id) WHERE asaas_invoice_id IS NOT NULL`,
    // Onda 2: PMOC na visita — checklist por equipamento, relatório e ART (services/contratos/pmocVisita.js)
    `CREATE TABLE IF NOT EXISTS visita_checklist (
        id TEXT PRIMARY KEY, tenant_id TEXT DEFAULT 'tnt_default', visita_id TEXT NOT NULL, equipamento_id TEXT NOT NULL,
        item_chave TEXT NOT NULL, resultado TEXT NOT NULL, observacao TEXT, executado_por TEXT, executado_em TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )`,
    `CREATE UNIQUE INDEX IF NOT EXISTS ux_visita_checklist_item ON visita_checklist(visita_id, equipamento_id, item_chave)`,
    `ALTER TABLE contrato_visitas ADD COLUMN IF NOT EXISTS relatorio_doc_id TEXT`,
    `ALTER TABLE contratos ADD COLUMN IF NOT EXISTS pmoc_rt_nome TEXT`,
    `ALTER TABLE contratos ADD COLUMN IF NOT EXISTS pmoc_rt_registro TEXT`,
    `ALTER TABLE contratos ADD COLUMN IF NOT EXISTS pmoc_art_numero TEXT`,
    `ALTER TABLE contratos ADD COLUMN IF NOT EXISTS pmoc_art_validade DATE`,
    // Onda 2: NPS ao encerrar o chamado (services/chamados/nps.js)
    `CREATE TABLE IF NOT EXISTS avaliacoes (
        id TEXT PRIMARY KEY, chamado_id TEXT NOT NULL, cliente_id TEXT, tecnico_id TEXT,
        nota INTEGER CHECK(nota >= 1 AND nota <= 5), comentario TEXT, tempo_resposta TEXT, qualidade_equipamento INTEGER,
        recomendaria INTEGER, responded_at TEXT DEFAULT (NOW()), created_at TEXT DEFAULT (NOW())
    )`,
    `ALTER TABLE avaliacoes ADD COLUMN IF NOT EXISTS nps INTEGER`,
    `ALTER TABLE avaliacoes ADD COLUMN IF NOT EXISTS origem TEXT`,
    `ALTER TABLE avaliacoes ADD COLUMN IF NOT EXISTS convite_id TEXT`,
    `ALTER TABLE avaliacoes ADD COLUMN IF NOT EXISTS tenant_id TEXT DEFAULT 'tnt_default'`,
    `CREATE TABLE IF NOT EXISTS avaliacao_convites (
        id TEXT PRIMARY KEY, chamado_id TEXT NOT NULL, cliente_id TEXT, tecnico_id TEXT, tenant_id TEXT DEFAULT 'tnt_default',
        token_hash TEXT, email TEXT, status TEXT NOT NULL DEFAULT 'enviado', criado_em TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        expira_em TIMESTAMP, respondido_em TIMESTAMP
    )`,
    `CREATE UNIQUE INDEX IF NOT EXISTS ux_avaliacao_convites_chamado ON avaliacao_convites(chamado_id)`,
    `CREATE UNIQUE INDEX IF NOT EXISTS ux_avaliacao_convites_token ON avaliacao_convites(token_hash) WHERE token_hash IS NOT NULL`,
    // Onda 2: pausa do SLA em "Aguardando Peça" (services/chamados/sla.js)
    `ALTER TABLE chamados ADD COLUMN IF NOT EXISTS sla_pausado_desde TIMESTAMP`,
    `ALTER TABLE chamados ADD COLUMN IF NOT EXISTS sla_pausa_horas NUMERIC(10, 2) DEFAULT 0`,
    // Onda 2: recebível único — fin_contas é o livro de contas a pagar/receber (cobranças + lançamentos) e fin_fluxo_caixa o caixa realizado
    `CREATE TABLE IF NOT EXISTS fin_contas (
        id SERIAL PRIMARY KEY, tipo TEXT NOT NULL, descricao TEXT NOT NULL, cliente_id TEXT, fornecedor TEXT,
        valor_inicial REAL NOT NULL, valor_final REAL, juros_por_dia REAL DEFAULT 0, dias_atraso INTEGER DEFAULT 0,
        data_vencimento DATE NOT NULL, data_pagamento DATE, status TEXT DEFAULT 'aberto', categoria TEXT, tenant_id TEXT,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )`,
    `CREATE TABLE IF NOT EXISTS fin_fluxo_caixa (
        id SERIAL PRIMARY KEY, tipo TEXT NOT NULL, categoria TEXT NOT NULL, descricao TEXT, valor REAL NOT NULL, data DATE NOT NULL,
        data_realizado DATE, status TEXT DEFAULT 'previsto', periodo TEXT, cliente_id TEXT, fornecedor TEXT, tenant_id TEXT,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )`,
    `ALTER TABLE fin_contas ADD COLUMN IF NOT EXISTS origem TEXT DEFAULT 'manual'`,
    `ALTER TABLE fin_contas ADD COLUMN IF NOT EXISTS cobranca_id TEXT`,
    `ALTER TABLE fin_contas ADD COLUMN IF NOT EXISTS ref_externa TEXT`,
    `ALTER TABLE fin_contas ADD COLUMN IF NOT EXISTS fornecedor_id TEXT`,
    `ALTER TABLE fin_contas ADD COLUMN IF NOT EXISTS contrato_id TEXT`,
    `ALTER TABLE fin_contas ADD COLUMN IF NOT EXISTS chamado_id TEXT`,
    `ALTER TABLE fin_contas ADD COLUMN IF NOT EXISTS valor_pago REAL`,
    `ALTER TABLE fin_contas ADD COLUMN IF NOT EXISTS forma_pagamento TEXT`,
    `ALTER TABLE fin_contas ADD COLUMN IF NOT EXISTS observacoes TEXT`,
    `ALTER TABLE fin_contas ADD COLUMN IF NOT EXISTS atualizado_em TIMESTAMP DEFAULT CURRENT_TIMESTAMP`,
    `ALTER TABLE fin_contas ADD COLUMN IF NOT EXISTS criado_por TEXT`,
    `ALTER TABLE fin_contas ADD COLUMN IF NOT EXISTS atualizado_por TEXT`,
    `CREATE UNIQUE INDEX IF NOT EXISTS ux_fin_contas_cobranca ON fin_contas(cobranca_id) WHERE cobranca_id IS NOT NULL`,
    `CREATE UNIQUE INDEX IF NOT EXISTS ux_fin_contas_ref ON fin_contas(tenant_id, ref_externa) WHERE ref_externa IS NOT NULL`,
    `ALTER TABLE fin_fluxo_caixa ADD COLUMN IF NOT EXISTS conta_id INTEGER`,
    `ALTER TABLE fin_fluxo_caixa ADD COLUMN IF NOT EXISTS origem TEXT`,
    `CREATE UNIQUE INDEX IF NOT EXISTS ux_fin_caixa_conta ON fin_fluxo_caixa(conta_id) WHERE conta_id IS NOT NULL`,
    // Comercial integrado (Fase 1): saldo consultado no banco (services/financeiro/caixa.js) e etiqueta de inadimplente no CRM
    `CREATE TABLE IF NOT EXISTS fin_saldo_banco (
        id SERIAL PRIMARY KEY, tenant_id TEXT NOT NULL DEFAULT 'tnt_default', provedor TEXT NOT NULL,
        saldo NUMERIC(14, 2), consultado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(), erro TEXT
    )`,
    `CREATE INDEX IF NOT EXISTS idx_fin_saldo_banco ON fin_saldo_banco(tenant_id, provedor, consultado_em)`,
    // Comercial integrado (Fase 2): reuniões comerciais, transcrição no servidor e ata pela IA (services/reunioes)
    `CREATE TABLE IF NOT EXISTS reunioes (
        id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL DEFAULT 'tnt_default', titulo TEXT NOT NULL, cliente TEXT, crm_lead_id TEXT,
        modalidade TEXT, data_reuniao DATE, responsavel_id TEXT, responsavel_nome TEXT, participantes TEXT,
        consentimento INTEGER NOT NULL DEFAULT 0, consentimento_texto TEXT, anotacoes TEXT,
        audio_caminho TEXT, audio_mime TEXT, audio_bytes INTEGER, duracao_seg INTEGER,
        transcricao TEXT, transcrito_em TIMESTAMPTZ, ata_json TEXT, ata_revisada_json TEXT, ia_modelo TEXT,
        status TEXT NOT NULL DEFAULT 'recebida', erro TEXT, tentativas INTEGER DEFAULT 0, proxima_em TIMESTAMPTZ,
        aprovada_por TEXT, aprovada_em TIMESTAMPTZ, crm_enviado_em TIMESTAMPTZ,
        criado_em TIMESTAMPTZ DEFAULT NOW(), atualizado_em TIMESTAMPTZ
    )`,
    `CREATE INDEX IF NOT EXISTS idx_reunioes_fila ON reunioes(status, proxima_em)`,
    `CREATE INDEX IF NOT EXISTS idx_reunioes_tenant ON reunioes(tenant_id, criado_em)`,
    `ALTER TABLE reunioes ADD COLUMN IF NOT EXISTS crm_contato_id TEXT`,
    // fase 3: e-mail de resumo ao cliente (rascunho e envio)
    `ALTER TABLE reunioes ADD COLUMN IF NOT EXISTS email_json TEXT`,
    `ALTER TABLE reunioes ADD COLUMN IF NOT EXISTS email_enviado_em TIMESTAMPTZ`,
    `ALTER TABLE reunioes ADD COLUMN IF NOT EXISTS email_enviado_para TEXT`,
    `ALTER TABLE reunioes ADD COLUMN IF NOT EXISTS email_enviado_por TEXT`,
    // Reuniões em vídeo (Google Agenda + Meet): reunião agendada pelo ERP
    `ALTER TABLE reunioes ADD COLUMN IF NOT EXISTS agendada_para TIMESTAMPTZ`,
    `ALTER TABLE reunioes ADD COLUMN IF NOT EXISTS duracao_prevista_min INTEGER`,
    `ALTER TABLE reunioes ADD COLUMN IF NOT EXISTS meet_url TEXT`,
    `ALTER TABLE reunioes ADD COLUMN IF NOT EXISTS calendar_event_id TEXT`,
    `ALTER TABLE reunioes ADD COLUMN IF NOT EXISTS calendar_link TEXT`,
    `ALTER TABLE reunioes ADD COLUMN IF NOT EXISTS convidados_json TEXT`,
    // Comercial integrado, fase C: cada cliente ligado a todos os seus negócios do CRM (ficha do cliente)
    `CREATE TABLE IF NOT EXISTS cliente_negocios (
        tenant_id TEXT NOT NULL DEFAULT 'tnt_default', cliente_id TEXT NOT NULL, crm_lead_id TEXT NOT NULL, crm_contato_id TEXT,
        titulo TEXT, status TEXT, origem TEXT, criado_em TIMESTAMPTZ DEFAULT NOW(), atualizado_em TIMESTAMPTZ,
        PRIMARY KEY (tenant_id, cliente_id, crm_lead_id)
    )`,
    `CREATE INDEX IF NOT EXISTS idx_cliente_negocios_lead ON cliente_negocios(crm_lead_id)`,
    `CREATE INDEX IF NOT EXISTS idx_reunioes_contato ON reunioes(tenant_id, crm_contato_id)`,
    `CREATE TABLE IF NOT EXISTS crm_inadimplencia (
        tenant_id TEXT NOT NULL DEFAULT 'tnt_default', cliente_id TEXT NOT NULL, email TEXT, contato_id TEXT,
        marcado INTEGER NOT NULL DEFAULT 0, erro TEXT, atualizado_em TIMESTAMPTZ, marcado_em TIMESTAMPTZ, desmarcado_em TIMESTAMPTZ,
        PRIMARY KEY (tenant_id, cliente_id)
    )`,
    // Comercial integrado, fase E: passos da implantação do cliente depois da assinatura (services/contratos/onboarding.js)
    `CREATE TABLE IF NOT EXISTS onboarding_passos (
        id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL DEFAULT 'tnt_default', contrato_id TEXT NOT NULL, cliente_id TEXT,
        passo TEXT NOT NULL, ordem INTEGER NOT NULL DEFAULT 0, quem TEXT NOT NULL DEFAULT 'auto', responsavel_id TEXT, responsavel_nome TEXT,
        prazo DATE, status TEXT NOT NULL DEFAULT 'pendente', nota TEXT, concluido_em TIMESTAMPTZ, concluido_por TEXT,
        criado_em TIMESTAMPTZ DEFAULT NOW(), atualizado_em TIMESTAMPTZ
    )`,
    `CREATE UNIQUE INDEX IF NOT EXISTS uq_onboarding_passos ON onboarding_passos(contrato_id, passo)`,
    `CREATE INDEX IF NOT EXISTS idx_onboarding_abertos ON onboarding_passos(tenant_id, status, prazo)`,
    `CREATE INDEX IF NOT EXISTS idx_onboarding_cliente ON onboarding_passos(cliente_id, criado_em)`,
    // Painel comercial: espelho do funil do CRM (lido de hora em hora pelo MCP) e histórico de etapas
    `CREATE TABLE IF NOT EXISTS crm_funil_etapas (
        tenant_id TEXT NOT NULL DEFAULT 'tnt_default', stage_id TEXT NOT NULL, pipeline_id TEXT NOT NULL, funil TEXT, funil_padrao INTEGER DEFAULT 0,
        etapa TEXT, posicao NUMERIC DEFAULT 0, ganho INTEGER DEFAULT 0, perdido INTEGER DEFAULT 0, atualizado_em TIMESTAMPTZ,
        PRIMARY KEY (tenant_id, stage_id)
    )`,
    `CREATE TABLE IF NOT EXISTS crm_funil_espelho (
        lead_id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL DEFAULT 'tnt_default', pipeline_id TEXT, stage_id TEXT, status TEXT, titulo TEXT, origem TEXT,
        valor NUMERIC, valor_recorrente NUMERIC, criado_em TIMESTAMPTZ, etapa_desde TIMESTAMPTZ, fechado_em TIMESTAMPTZ, motivo_perda TEXT,
        perdido_na_etapa TEXT, nao_comercial INTEGER DEFAULT 0, contato_id TEXT, visto_em TIMESTAMPTZ, removido_em TIMESTAMPTZ
    )`,
    `CREATE INDEX IF NOT EXISTS idx_crm_funil_espelho ON crm_funil_espelho(tenant_id, pipeline_id, status)`,
    `CREATE TABLE IF NOT EXISTS crm_funil_historico (
        id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL DEFAULT 'tnt_default', lead_id TEXT NOT NULL, pipeline_id TEXT, stage_id TEXT NOT NULL,
        entrou_em TIMESTAMPTZ NOT NULL, saiu_em TIMESTAMPTZ, saiu_para TEXT, criado_em TIMESTAMPTZ DEFAULT NOW()
    )`,
    `CREATE INDEX IF NOT EXISTS idx_crm_funil_historico_lead ON crm_funil_historico(lead_id, saiu_em)`,
    `CREATE INDEX IF NOT EXISTS idx_crm_funil_historico_etapa ON crm_funil_historico(tenant_id, pipeline_id, stage_id)`,
    // Painel comercial: números do Sellbird (acumulados), gravados uma vez por dia pelo servidor
    `CREATE TABLE IF NOT EXISTS prospeccao_diaria (
        tenant_id TEXT NOT NULL DEFAULT 'tnt_default', dia DATE NOT NULL, empresas INTEGER DEFAULT 0, prospects INTEGER DEFAULT 0,
        emails_enviados INTEGER DEFAULT 0, respostas INTEGER DEFAULT 0, respostas_positivas INTEGER DEFAULT 0, descadastros INTEGER DEFAULT 0,
        envio_status TEXT, atualizado_em TIMESTAMPTZ DEFAULT NOW(), PRIMARY KEY (tenant_id, dia)
    )`,
    // Saúde do sistema: sinais que o servidor (fora do container) envia por infra/servidor/erp-sinais.sh
    `CREATE TABLE IF NOT EXISTS saude_sinais (
        nome TEXT PRIMARY KEY, estado TEXT NOT NULL DEFAULT 'ok', detalhe TEXT, atualizado_em BIGINT NOT NULL
    )`,
    // Onda 1: dados que eram só do navegador (services/colecoes.js)
    `CREATE TABLE IF NOT EXISTS erp_colecoes (
        tenant_id TEXT NOT NULL DEFAULT 'tnt_default',
        colecao TEXT NOT NULL,
        id TEXT NOT NULL,
        dados JSONB NOT NULL,
        criado_por TEXT,
        atualizado_por TEXT,
        criado_em TIMESTAMPTZ DEFAULT NOW(),
        atualizado_em TIMESTAMPTZ DEFAULT NOW(),
        excluido_em TIMESTAMPTZ,
        PRIMARY KEY (tenant_id, colecao, id)
    )`,
    `CREATE INDEX IF NOT EXISTS idx_erp_colecoes_lista ON erp_colecoes(tenant_id, colecao, atualizado_em) WHERE excluido_em IS NULL`,
    // Onda 2: categorias financeiras padrão (antes eram só os dados de demonstração do navegador)
    `INSERT INTO erp_colecoes (tenant_id, colecao, id, dados, criado_por, atualizado_por) VALUES
        ('tnt_default', 'financial_categories', 'fcat1', '{"id":"fcat1","name":"Manutenção","type":"receita","color":"#2EA043"}'::jsonb, 'sistema', 'sistema'),
        ('tnt_default', 'financial_categories', 'fcat2', '{"id":"fcat2","name":"Instalação","type":"receita","color":"#00AEEF"}'::jsonb, 'sistema', 'sistema'),
        ('tnt_default', 'financial_categories', 'fcat3', '{"id":"fcat3","name":"Peças","type":"receita","color":"#FF6B00"}'::jsonb, 'sistema', 'sistema'),
        ('tnt_default', 'financial_categories', 'fcat4', '{"id":"fcat4","name":"PMOC","type":"receita","color":"#8B949E"}'::jsonb, 'sistema', 'sistema'),
        ('tnt_default', 'financial_categories', 'fcat_cob', '{"id":"fcat_cob","name":"Cobranças de contratos","type":"receita","color":"#1F6FEB"}'::jsonb, 'sistema', 'sistema'),
        ('tnt_default', 'financial_categories', 'fcat5', '{"id":"fcat5","name":"Salários","type":"despesa","color":"#DA3633"}'::jsonb, 'sistema', 'sistema'),
        ('tnt_default', 'financial_categories', 'fcat6', '{"id":"fcat6","name":"Fornecedores","type":"despesa","color":"#DA3633"}'::jsonb, 'sistema', 'sistema'),
        ('tnt_default', 'financial_categories', 'fcat7', '{"id":"fcat7","name":"Impostos","type":"despesa","color":"#8B949E"}'::jsonb, 'sistema', 'sistema'),
        ('tnt_default', 'financial_categories', 'fcat8', '{"id":"fcat8","name":"Aluguel/Contas","type":"despesa","color":"#DA3633"}'::jsonb, 'sistema', 'sistema')
        ON CONFLICT (tenant_id, colecao, id) DO NOTHING`,
    // Onda 1: verificação em duas etapas no servidor (services/DoisFatores.js)
    `ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS twofa_secret TEXT`,
    `ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS twofa_pendente TEXT`,
    `ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS twofa_recuperacao TEXT`,
    `ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS twofa_ativado_em TIMESTAMP`,
    // Onda 0: histórico e trava das rotinas automáticas (services/rotinas.js)
    `CREATE TABLE IF NOT EXISTS rotinas_execucoes (
        id TEXT PRIMARY KEY,
        nome TEXT NOT NULL,
        origem TEXT DEFAULT 'agenda',
        inicio BIGINT NOT NULL,
        fim BIGINT,
        duracao_ms INTEGER,
        status TEXT NOT NULL,
        resultado TEXT,
        erro TEXT
    )`,
    `CREATE INDEX IF NOT EXISTS idx_rotinas_execucoes_nome ON rotinas_execucoes(nome, inicio)`,
    `CREATE TABLE IF NOT EXISTS rotinas_lock (
        nome TEXT PRIMARY KEY,
        ate BIGINT NOT NULL DEFAULT 0,
        dono TEXT
    )`,
    `CREATE INDEX IF NOT EXISTS idx_chamados_sla_estado ON chamados(sla_estado, data_abertura)`,
    `CREATE TABLE IF NOT EXISTS crm_saida (
        id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL DEFAULT 'tnt_default',
        contrato_id TEXT,
        lead_id TEXT NOT NULL,
        evento TEXT NOT NULL,
        corpo_json TEXT,
        status TEXT NOT NULL DEFAULT 'pendente',
        tentativas INTEGER DEFAULT 0,
        erro TEXT,
        proxima_em TIMESTAMP,
        enviado_em TIMESTAMP,
        criado_em TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )`,
    `CREATE INDEX IF NOT EXISTS idx_crm_saida_status ON crm_saida(status, proxima_em)`,
    `INSERT INTO bancos_referencia (ispb, nome_reduzido, codigo_comp, nome_extenso, suporte_cobranca, ativo)
        SELECT '19540550', 'ASAAS IP S.A.', '461', 'Asaas Gestão Financeira Instituição de Pagamento S.A.', 1, 1
        WHERE NOT EXISTS (SELECT 1 FROM bancos_referencia WHERE ispb = '19540550')`,
    // Coluna tenant_id nas tabelas filtradas por empresa (infra/tenantAwareDb.js →
    // KNOWN_TENANT_TABLES). Sem ela: "column tenant_id does not exist" (500) em
    // clientes, cobranças, aprovações... Registros existentes ficam na empresa padrão.
    `DO $$
    DECLARE t text;
    BEGIN
        FOREACH t IN ARRAY ARRAY['clientes','contratos','cobrancas','cobrancas_recorrentes','equipamentos',
            'manutencoes_preventivas','checklist_registros','faturas','itens_fatura','leads','cotacoes',
            'cotacao_itens','chamados','avaliacoes','pending_approvals','inventory','logs_auditoria',
            'logs_notificacoes','webhooks_recebidos','contratos_gerados']
        LOOP
            IF to_regclass('public.' || t) IS NOT NULL THEN
                EXECUTE format('ALTER TABLE %I ADD COLUMN IF NOT EXISTS tenant_id TEXT DEFAULT %L', t, 'tnt_default');
                EXECUTE format('UPDATE %I SET tenant_id = %L WHERE tenant_id IS NULL', t, 'tnt_default');
                EXECUTE format('CREATE INDEX IF NOT EXISTS %I ON %I (tenant_id)', 'idx_' || t || '_tenant_id', t);
            END IF;
        END LOOP;
    END $$`,
    // Portal do cliente: portal_users ja existe em producao, mas portal_sessions e portal_notifications nunca foram
    // criadas no Postgres (so no modo SQLite). Sem portal_sessions o login do cliente falha com
    // 'relation "portal_sessions" does not exist'.
    `CREATE TABLE IF NOT EXISTS portal_users (
        id TEXT PRIMARY KEY,
        cliente_id TEXT NOT NULL,
        email TEXT UNIQUE NOT NULL,
        password_hash TEXT NOT NULL,
        nome TEXT,
        telefone TEXT,
        ativo INTEGER DEFAULT 1,
        email_verificado INTEGER DEFAULT 0,
        ultimo_login_at TIMESTAMP,
        ultimo_login_ip TEXT,
        password_reset_token TEXT,
        password_reset_expira_em TIMESTAMP,
        failed_login_count INTEGER DEFAULT 0,
        locked_until TIMESTAMP,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (cliente_id) REFERENCES clientes(id) ON DELETE CASCADE
    )`,
    `CREATE TABLE IF NOT EXISTS portal_sessions (
        id TEXT PRIMARY KEY,
        portal_user_id TEXT NOT NULL,
        jti TEXT UNIQUE NOT NULL,
        ip TEXT,
        user_agent TEXT,
        expira_em TIMESTAMP NOT NULL,
        revogada_em TIMESTAMP,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (portal_user_id) REFERENCES portal_users(id) ON DELETE CASCADE
    )`,
    `CREATE INDEX IF NOT EXISTS idx_portal_sessions_user ON portal_sessions(portal_user_id)`,
    `CREATE INDEX IF NOT EXISTS idx_portal_sessions_jti ON portal_sessions(jti)`,
    `CREATE TABLE IF NOT EXISTS portal_notifications (
        id TEXT PRIMARY KEY,
        portal_user_id TEXT NOT NULL,
        tipo TEXT NOT NULL,
        titulo TEXT NOT NULL,
        mensagem TEXT,
        link TEXT,
        lida_em TIMESTAMP,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (portal_user_id) REFERENCES portal_users(id) ON DELETE CASCADE
    )`,
    `CREATE INDEX IF NOT EXISTS idx_portal_notif_user ON portal_notifications(portal_user_id, lida_em)`,
    // Vincula os usuarios ativos a empresa padrao (mesma regra do modo SQLite).
    `INSERT INTO tenant_users (id, tenant_id, usuario_id, role, ativo, convidado_por, convidado_em, aceito_em)
        SELECT 'tu_' || u.id, 'tnt_default', u.id,
               CASE WHEN u.role IN ('superadmin', 'admin') THEN 'owner' ELSE 'user' END,
               1, NULL, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
        FROM usuarios u
        WHERE COALESCE(u.ativo, 1) = 1
          AND NOT EXISTS (SELECT 1 FROM tenant_users tu WHERE tu.usuario_id = u.id AND tu.tenant_id = 'tnt_default')
        ON CONFLICT DO NOTHING`,
    // Assinatura eletrônica própria do ERP (documentos internos e, depois, contratos). Datas em TEXT ISO UTC.
    `CREATE TABLE IF NOT EXISTS documentos_assinatura (
        id TEXT PRIMARY KEY,
        tenant_id TEXT DEFAULT 'tnt_default',
        titulo TEXT NOT NULL,
        tipo TEXT NOT NULL DEFAULT 'interno',
        conteudo TEXT NOT NULL,
        versao INTEGER NOT NULL DEFAULT 1,
        hash_conteudo TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'rascunho',
        referencia_tipo TEXT,
        referencia_id TEXT,
        criado_por TEXT,
        criado_em TEXT,
        enviado_em TEXT,
        concluido_em TEXT,
        pdf_base64 TEXT,
        pdf_sha256 TEXT,
        codigo_verificacao TEXT
    )`,
    `CREATE INDEX IF NOT EXISTS idx_docassin_tenant_status ON documentos_assinatura (tenant_id, status)`,
    `CREATE TABLE IF NOT EXISTS documento_signatarios (
        id TEXT PRIMARY KEY,
        documento_id TEXT NOT NULL,
        ordem INTEGER NOT NULL DEFAULT 1,
        papel TEXT,
        usuario_id TEXT,
        nome TEXT,
        email TEXT,
        status TEXT NOT NULL DEFAULT 'pendente',
        leu_ate_fim_em TEXT,
        codigo_hash TEXT,
        codigo_enviado_em TEXT,
        codigo_expira_em TEXT,
        tentativas INTEGER NOT NULL DEFAULT 0,
        assinado_em TEXT,
        ip TEXT,
        user_agent TEXT,
        nome_digitado TEXT,
        hash_assinado TEXT,
        versao_assinada INTEGER
    )`,
    `CREATE INDEX IF NOT EXISTS idx_docsig_doc ON documento_signatarios (documento_id)`,
    `CREATE INDEX IF NOT EXISTS idx_docsig_usuario ON documento_signatarios (usuario_id, status)`,
    `CREATE TABLE IF NOT EXISTS documento_eventos (
        id TEXT PRIMARY KEY,
        documento_id TEXT NOT NULL,
        quando TEXT NOT NULL,
        usuario_id TEXT,
        evento TEXT NOT NULL,
        detalhe TEXT
    )`,
    `CREATE INDEX IF NOT EXISTS idx_docevt_doc ON documento_eventos (documento_id)`,
    // Trilha encadeada: cada evento novo guarda o hash do anterior; os antigos (seq nulo) ficam fora da cadeia.
    `ALTER TABLE documento_eventos ADD COLUMN IF NOT EXISTS seq INTEGER`,
    `ALTER TABLE documento_eventos ADD COLUMN IF NOT EXISTS hash_anterior TEXT`,
    `ALTER TABLE documento_eventos ADD COLUMN IF NOT EXISTS hash_evento TEXT`,
    `CREATE UNIQUE INDEX IF NOT EXISTS idx_docevt_seq ON documento_eventos (documento_id, seq) WHERE seq IS NOT NULL`,
    `ALTER TABLE documentos_assinatura ADD COLUMN IF NOT EXISTS trilha_hash TEXT`,
    // Lembretes de assinatura (dias 3, 6 e 9 do prazo) e recusa com motivo
    `ALTER TABLE contratos ADD COLUMN IF NOT EXISTS assinatura_lembretes INTEGER DEFAULT 0`,
    `ALTER TABLE contratos ADD COLUMN IF NOT EXISTS assinatura_ultimo_lembrete_em TEXT`,
    `ALTER TABLE documentos_assinatura ADD COLUMN IF NOT EXISTS lembretes_enviados INTEGER DEFAULT 0`,
    `ALTER TABLE documentos_assinatura ADD COLUMN IF NOT EXISTS ultimo_lembrete_em TEXT`,
    // App do técnico: etiqueta (QR) do equipamento e rota do deslocamento até o cliente
    `ALTER TABLE equipamentos ADD COLUMN IF NOT EXISTS etiqueta TEXT`,
    `CREATE UNIQUE INDEX IF NOT EXISTS ux_equipamentos_etiqueta ON equipamentos(tenant_id, etiqueta) WHERE etiqueta IS NOT NULL`,
    `CREATE TABLE IF NOT EXISTS rotas_tecnico (
        id TEXT PRIMARY KEY, tenant_id TEXT DEFAULT 'tnt_default', tecnico_id TEXT NOT NULL, chamado_id TEXT,
        status TEXT DEFAULT 'ativa', inicio_em TIMESTAMP DEFAULT CURRENT_TIMESTAMP, fim_em TIMESTAMP,
        distancia_km REAL DEFAULT 0, pontos INTEGER DEFAULT 0, consentimento_em TIMESTAMP, criado_em TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )`,
    `CREATE INDEX IF NOT EXISTS idx_rotas_tecnico ON rotas_tecnico(tenant_id, tecnico_id, inicio_em)`,
    `CREATE TABLE IF NOT EXISTS rota_pontos (
        id BIGSERIAL PRIMARY KEY, rota_id TEXT NOT NULL, uid TEXT NOT NULL, latitude REAL NOT NULL, longitude REAL NOT NULL,
        precisao REAL, velocidade REAL, registrado_em TIMESTAMP NOT NULL, UNIQUE (rota_id, uid)
    )`,
    `CREATE INDEX IF NOT EXISTS idx_rota_pontos_data ON rota_pontos(registrado_em)`,
    // Consentimento da localização do técnico: uma linha por aceite (versão do texto, aceite e retirada)
    `CREATE TABLE IF NOT EXISTS consentimentos_localizacao (
        id TEXT PRIMARY KEY, tenant_id TEXT DEFAULT 'tnt_default', usuario_id TEXT NOT NULL, versao TEXT NOT NULL,
        aceito_em TIMESTAMP DEFAULT CURRENT_TIMESTAMP, revogado_em TIMESTAMP
    )`,
    `CREATE INDEX IF NOT EXISTS idx_consent_loc ON consentimentos_localizacao(tenant_id, usuario_id, versao)`,
];

async function ensureSchema(dbRun) {
    let ok = 0;
    for (const sql of STATEMENTS) {
        try { await dbRun(sql); ok++; }
        catch (e) { console.warn('[ensureSchema] falhou:', sql.split('\n')[0].slice(0, 80), '-', e.message); }
    }
    console.log(`[ensureSchema] ${ok}/${STATEMENTS.length} ajustes de schema conferidos.`);
    return ok;
}

module.exports = { ensureSchema, STATEMENTS };
