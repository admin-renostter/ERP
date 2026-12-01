/**
 * PMOC (planos, equipamentos, manutenções) e histórico de notificações.
 * Rotas antigas que ficavam no meio do server.js — movidas sem mudança de comportamento (Onda 3).
 * O código abaixo é o mesmo de antes; só recebe do server.js os objetos compartilhados.
 */

module.exports = function registrar(app, { requireRole, dbAll, dbGet, pmocManager }) {

// ═══════════════════════════════════════════
// MÓDULO PMOC — Rotas REST
// ═══════════════════════════════════════════

// GET /api/pmoc/kpis — Dashboard KPIs
// SECURITY HARDENING 2 — V02
app.get('/api/pmoc/kpis', requireRole('admin', 'superadmin', 'tech', 'financeiro'), async (req, res) => {
    try {
        const kpis = await pmocManager.getPmocKPIs();
        res.json({ success: true, data: kpis });
    } catch (e) { res.status(500).json({ success: false, error: e.message }); }
});

// GET /api/pmoc/pendentes — PMOCs pendentes de execução
app.get('/api/pmoc/pendentes', requireRole('admin', 'superadmin', 'tech', 'financeiro'), async (req, res) => {
    try {
        const dados = await pmocManager.getPendentesProximoVencimento();
        res.json({ success: true, data: dados });
    } catch (e) { res.status(500).json({ success: false, error: e.message }); }
});

// GET /api/pmoc/vencidas — PMOCs já vencidas
app.get('/api/pmoc/vencidas', requireRole('admin', 'superadmin', 'tech', 'financeiro'), async (req, res) => {
    try {
        const dados = await pmocManager.getVencidas();
        res.json({ success: true, data: dados });
    } catch (e) { res.status(500).json({ success: false, error: e.message }); }
});

// GET /api/pmoc/equipamentos — Listar equipamentos
app.get('/api/pmoc/equipamentos', requireRole('admin', 'superadmin', 'tech', 'financeiro'), async (req, res) => {
    try {
        const { clienteId, contractId, status, page, size } = req.query;
        const r = await pmocManager.listarEquipamentos({ clienteId, contractId, status, page, size });
        res.json({ success: true, ...r });
    } catch (e) { res.status(500).json({ success: false, error: e.message }); }
});

// GET /api/pmoc/equipamentos/:id — Detalhe
app.get('/api/pmoc/equipamentos/:id', requireRole('admin', 'superadmin', 'tech', 'financeiro'), async (req, res) => {
    try {
        const eq = await pmocManager.buscarEquipamento(req.params.id);
        if (!eq) return res.status(404).json({ success: false, error: 'Equipamento não encontrado' });
        res.json({ success: true, data: eq });
    } catch (e) { res.status(500).json({ success: false, error: e.message }); }
});

// POST /api/pmoc/equipamentos — Criar equipamento
app.post('/api/pmoc/equipamentos', requireRole('admin', 'superadmin', 'tech'), async (req, res) => {
    try {
        const { clienteId, contractId, localInstalacao, marca, modelo, numeroSerie,
                potenciaBtu, potenciaKw, tipoEquipamento, refrigerante, regimeServico,
                dataInstalacao, observacoes } = req.body;
        if (!clienteId) return res.status(400).json({ success: false, error: 'clienteId é obrigatório' });
        if (potenciaBtu && potenciaBtu >= 75000) {
            console.log(`[PMOC] Equipamento ${potenciaBtu} BTU — PMOC obrigatório`);
        }
        const eq = await pmocManager.criarEquipamento({ clienteId, contractId, localInstalacao, marca, modelo, numeroSerie, potenciaBtu, potenciaKw, tipoEquipamento, refrigerante, regimeServico, dataInstalacao, observacoes });
        res.status(201).json({ success: true, data: eq });
    } catch (e) { res.status(500).json({ success: false, error: e.message }); }
});

// PATCH /api/pmoc/equipamentos/:id — Atualizar
app.patch('/api/pmoc/equipamentos/:id', requireRole('admin', 'superadmin', 'tech'), async (req, res) => {
    try {
        const eq = await pmocManager.atualizarEquipamento(req.params.id, req.body);
        res.json({ success: true, data: eq });
    } catch (e) { res.status(400).json({ success: false, error: e.message }); }
});

// DELETE /api/pmoc/equipamentos/:id — Excluir
app.delete('/api/pmoc/equipamentos/:id', requireRole('admin', 'superadmin'), async (req, res) => {
    try {
        await pmocManager.excluirEquipamento(req.params.id);
        res.json({ success: true });
    } catch (e) { res.status(400).json({ success: false, error: e.message }); }
});

// GET /api/pmoc/manutencoes — Listar manutenções
app.get('/api/pmoc/manutencoes', requireRole('admin', 'superadmin', 'tech', 'financeiro'), async (req, res) => {
    try {
        const { equipamentoId, status, tecnicoId, dataInicio, dataFim, page, size } = req.query;
        const r = await pmocManager.listarManutencoes({ equipamentoId, status, tecnicoId, dataInicio, dataFim, page, size });
        res.json({ success: true, ...r });
    } catch (e) { res.status(500).json({ success: false, error: e.message }); }
});

// GET /api/pmoc/manutencoes/:id — Detalhe com checklist
app.get('/api/pmoc/manutencoes/:id', requireRole('admin', 'superadmin', 'tech', 'financeiro'), async (req, res) => {
    try {
        const m = await pmocManager.buscarManutencao(req.params.id);
        if (!m) return res.status(404).json({ success: false, error: 'Manutenção não encontrada' });
        res.json({ success: true, data: m });
    } catch (e) { res.status(500).json({ success: false, error: e.message }); }
});

// POST /api/pmoc/manutencoes/:id/executar — Executar manutenção (checklist)
app.post('/api/pmoc/manutencoes/:id/executar', requireRole('admin', 'superadmin', 'tech'), async (req, res) => {
    try {
        const { itens, tecnicoId, observacoesGerais, custoMaoObra, custoPecas } = req.body;
        if (!itens || !itens.length) return res.status(400).json({ success: false, error: 'itens é obrigatório' });
        const m = await pmocManager.executarManutencao(req.params.id, { itens, tecnicoId, observacoesGerais, custoMaoObra, custoPecas });
        res.json({ success: true, data: m });
    } catch (e) { res.status(400).json({ success: false, error: e.message }); }
});

// PATCH /api/pmoc/manutencoes/:id/reagendar — Reagendar
app.patch('/api/pmoc/manutencoes/:id/reagendar', requireRole('admin', 'superadmin', 'tech'), async (req, res) => {
    try {
        const { novaData } = req.body;
        if (!novaData) return res.status(400).json({ success: false, error: 'novaData é obrigatória' });
        await pmocManager.reagendarManutencao(req.params.id, novaData);
        res.json({ success: true });
    } catch (e) { res.status(400).json({ success: false, error: e.message }); }
});

// GET /api/pmoc/checklist/:tipo — Itens do checklist por tipo
app.get('/api/pmoc/checklist/:tipo', requireRole('admin', 'superadmin', 'tech', 'financeiro'), async (req, res) => {
    try {
        const itens = await pmocManager.getChecklist(req.params.tipo);
        res.json({ success: true, data: itens });
    } catch (e) { res.status(500).json({ success: false, error: e.message }); }
});

// POST /api/pmoc/checklist — Adicionar item ao checklist
app.post('/api/pmoc/checklist', requireRole('admin', 'superadmin', 'tech'), async (req, res) => {
    try {
        const { tipoManutencao, descricao, categoria, obrigatorio } = req.body;
        if (!tipoManutencao || !descricao) return res.status(400).json({ success: false, error: 'tipoManutencao e descricao são obrigatórios' });
        const r = await pmocManager.adicionarItemChecklist({ tipoManutencao, descricao, categoria, obrigatorio });
        res.status(201).json(r);
    } catch (e) { res.status(500).json({ success: false, error: e.message }); }
});

// GET /api/pmoc/relatorio/:clienteId — Dados para relatório PMOC
app.get('/api/pmoc/relatorio/:clienteId', requireRole('admin', 'superadmin', 'tech', 'financeiro'), async (req, res) => {
    try {
        const rel = await pmocManager.gerarRelatorioPMOC(req.params.clienteId);
        res.json({ success: true, data: rel });
    } catch (e) { res.status(500).json({ success: false, error: e.message }); }
});

// GET /api/pmoc/configs — Configurações PMOC
app.get('/api/pmoc/configs', requireRole('admin', 'superadmin', 'tech', 'financeiro'), async (req, res) => {
    try {
        const cfg = await pmocManager.getAllConfigs();
        res.json({ success: true, data: cfg });
    } catch (e) { res.status(500).json({ success: false, error: e.message }); }
});

// PATCH /api/pmoc/configs — Atualizar configuração
app.patch('/api/pmoc/configs', requireRole('admin', 'superadmin'), async (req, res) => {
    try {
        const { nome, valor } = req.body;
        if (!nome || valor === undefined) return res.status(400).json({ success: false, error: 'nome e valor obrigatórios' });
        await pmocManager.updateConfig(nome, String(valor));
        res.json({ success: true });
    } catch (e) { res.status(500).json({ success: false, error: e.message }); }
});

// GET /api/pmoc/cliente/:clienteId/manutencoes — Manutenções de um cliente (para portal cliente)
// SECURITY HARDENING 2 — V02: portal cliente usa /api/portal/* com sua própria auth;
// esta rota expõe dados agregados, então exige role interno
app.get('/api/pmoc/cliente/:clienteId/manutencoes', requireRole('admin', 'superadmin', 'tech', 'financeiro'), async (req, res) => {
    try {
        const { status, size = 20 } = req.query;
        const params = [req.params.clienteId];
        const wheres = ['e.cliente_id = ?'];
        if (status) { wheres.push('m.status = ?'); params.push(status); }
        const limit = Math.min(parseInt(size) || 20, 100);
        const rows = await dbAll(
            `SELECT m.*, e.marca, e.modelo, e.local_instalacao, e.potencia_btu
             FROM manutencoes_preventivas m
             JOIN equipamentos e ON m.equipamento_id = e.id
             WHERE ${wheres.join(' AND ')}
             ORDER BY m.proxima_data DESC LIMIT ?`,
            [...params, limit]
        );
        res.json({ success: true, data: rows });
    } catch (e) { res.status(500).json({ success: false, error: e.message }); }
});

// GET /api/pmoc/cliente/:clienteId/equipamentos — Equipamentos de um cliente
app.get('/api/pmoc/cliente/:clienteId/equipamentos', requireRole('admin', 'superadmin', 'tech', 'financeiro'), async (req, res) => {
    try {
        const rows = await dbAll(
            `SELECT e.*,
                (SELECT MIN(m.proxima_data) FROM manutencoes_preventivas m WHERE m.equipamento_id = e.id AND m.status = 'Pendente') as proxima_manut
             FROM equipamentos e WHERE e.cliente_id = ? ORDER BY e.local_instalacao`,
            [req.params.clienteId]
        );
        res.json({ success: true, data: rows });
    } catch (e) { res.status(500).json({ success: false, error: e.message }); }
});

// GET /api/equipamentos/:id/historico — Histórico unificado (manutenções + chamados + checklists)
// SECURITY HARDENING 2 — V02: inclui dados sensíveis (custos, garantia, peças)
app.get('/api/equipamentos/:id/historico', requireRole('admin', 'superadmin', 'tech', 'financeiro'), async (req, res) => {
    try {
        const equipId = req.params.id;

        // 1. Dados do equipamento
        const equip = await dbGet(
            `SELECT e.*, c.nome as cliente_nome, c.fantasia as cliente_fantasia, c.telefone as cliente_telefone, c.celular as cliente_celular
             FROM equipamentos e
             LEFT JOIN clientes c ON c.id = e.cliente_id
             WHERE e.id = ?`, [equipId]
        );
        if (!equip) return res.status(404).json({ success: false, error: 'Equipamento não encontrado' });

        // 2. Manutenções PMOC (com checklists)
        const manutencoes = await dbAll(
            `SELECT m.*, t.nome as tecnico_nome,
                (SELECT COUNT(*) FROM checklist_registros cr WHERE cr.manutencao_id = m.id) as total_checklist,
                (SELECT COUNT(*) FROM checklist_registros cr WHERE cr.manutencao_id = m.id AND cr.concluido = 1) as checklist_ok
             FROM manutencoes_preventivas m
             LEFT JOIN usuarios t ON t.id = m.tecnico_id
             WHERE m.equipamento_id = ?
             ORDER BY m.data_programada DESC, m.created_at DESC
             LIMIT 100`, [equipId]
        );

        // 3. Chamados / OS vinculados (via cliente + categoria)
        const chamados = await dbAll(
            `SELECT c.id, c.num, c.titulo, c.status, c.priority, c.category, c.created_at, c.updated_at,
                t.nome as tecnico_nome
             FROM chamados c
             LEFT JOIN usuarios t ON t.id = c.assigned_to
             WHERE c.cliente_id = ?
               AND (c.category IN ('corretiva', 'preventiva', 'instalacao', 'pmoc')
                    OR c.titulo LIKE ?
                    OR c.descricao LIKE ?)
             ORDER BY c.created_at DESC
             LIMIT 50`,
            [equip.cliente_id, `%${equip.modelo || ''}%`, `%${equip.numero_serie || ''}%`]
        );

        // 4. Garantia ativa (verifica logs_garantia)
        const garantia = await dbAll(
            `SELECT lg.*, c.num as chamado_num, c.titulo as chamado_titulo
             FROM logs_garantia lg
             LEFT JOIN chamados c ON c.id = lg.chamado_id
             WHERE c.cliente_id = ?
             ORDER BY lg.created_at DESC
             LIMIT 10`, [equip.cliente_id]
        );

        // 5. Custos totais (estimado)
        const pecasUsadas = await dbAll(
            `SELECT sm.*, sm.quantity as qtd, p.nome as peca_nome, p.sku as peca_sku,
                (sm.quantity * COALESCE(sm.unit_cost, 0)) as custo_total
             FROM stock_movements sm
             LEFT JOIN inventory p ON p.id = sm.part_id
             WHERE sm.ticket_id IN (SELECT id FROM chamados WHERE cliente_id = ?)
               AND sm.type = 'saida'
             ORDER BY sm.created_at DESC
             LIMIT 30`, [equip.cliente_id]
        );
        const custoTotal = pecasUsadas.reduce((s, p) => s + (p.custo_total || 0), 0);

        // 6. Estatísticas
        const stats = {
            total_manutencoes: manutencoes.length,
            manutencoes_concluidas: manutencoes.filter(m => m.status === 'Concluída' || m.status === 'Concluido').length,
            manutencoes_pendentes: manutencoes.filter(m => m.status === 'Pendente').length,
            proxima_manutencao: manutencoes.find(m => m.status === 'Pendente' && m.proxima_data)?.proxima_data || null,
            total_chamados: chamados.length,
            chamados_abertos: chamados.filter(c => !['resolvido', 'fechado', 'cancelado'].includes(c.status)).length,
            custo_total_pecas: custoTotal,
            // Idade do equipamento
            idade_anos: equip.data_instalacao ? Math.floor((Date.now() - new Date(equip.data_instalacao).getTime()) / (365.25 * 24 * 3600 * 1000)) : null,
            // Tempo médio entre manutenções (dias)
            intervalo_medio_dias: manutencoes.length > 1 ? calcularIntervaloMedio(manutencoes) : null
        };

        function calcularIntervaloMedio(manuts) {
            const datas = manuts.filter(m => m.data_programada).map(m => new Date(m.data_programada).getTime()).sort((a, b) => a - b);
            if (datas.length < 2) return null;
            const intervalos = [];
            for (let i = 1; i < datas.length; i++) {
                intervalos.push((datas[i] - datas[i-1]) / (24 * 3600 * 1000));
            }
            return Math.round(intervalos.reduce((s, v) => s + v, 0) / intervalos.length);
        }

        // 7. Eventos unificados (timeline)
        const eventos = [];
        manutencoes.forEach(m => {
            eventos.push({
                tipo: 'manutencao',
                data: m.data_programada || m.created_at,
                titulo: `Manutenção ${m.tipo || ''}`.trim(),
                status: m.status,
                detalhe: m.observacoes || m.descricao,
                tecnico: m.tecnico_nome,
                meta: {
                    total_checklist: m.total_checklist,
                    checklist_ok: m.checklist_ok,
                    id: m.id
                }
            });
        });
        chamados.forEach(c => {
            eventos.push({
                tipo: 'chamado',
                data: c.created_at,
                titulo: c.titulo,
                status: c.status,
                detalhe: `Prioridade: ${c.priority} | Categoria: ${c.category}`,
                tecnico: c.tecnico_nome,
                meta: {
                    num: c.num,
                    priority: c.priority,
                    id: c.id
                }
            });
        });
        garantia.forEach(g => {
            eventos.push({
                tipo: 'garantia',
                data: g.created_at,
                titulo: `Garantia: ${g.evento || g.tipo_evento || 'evento'}`,
                status: g.status || 'registrado',
                detalhe: g.observacoes,
                meta: { id: g.id, chamado_num: g.chamado_num }
            });
        });
        // Ordena cronologicamente (mais recente primeiro)
        eventos.sort((a, b) => new Date(b.data) - new Date(a.data));

        res.json({
            success: true,
            data: {
                equipamento: equip,
                stats,
                manutencoes,
                chamados,
                garantia,
                pecas_usadas: pecasUsadas,
                custo_pecas_total: custoTotal,
                eventos,
                ultima_atualizacao: new Date().toISOString()
            }
        });
    } catch (e) { res.status(500).json({ success: false, error: e.message }); }
});

// ── Notificações (Histórico) ──
// SECURITY HARDENING 2 — V02
app.get('/api/cobrancas/:id/notificacoes', requireRole('admin', 'superadmin', 'financeiro', 'tech'), async (req, res) => {
    try {
        const rows = await dbAll('SELECT * FROM logs_notificacoes WHERE cobranca_id = ? ORDER BY created_at DESC', [req.params.id]);
        res.json({ success: true, data: rows });
    } catch (e) { res.status(500).json({ success: false, error: e.message }); }
});

};
