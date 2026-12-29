/**
 * Cotações / dimensionamento HVAC e proposta em PDF.
 * Rotas antigas que ficavam no meio do server.js — movidas sem mudança de comportamento (Onda 3).
 * O código abaixo é o mesmo de antes; só recebe do server.js os objetos compartilhados.
 */

module.exports = function registrar(app, { requireRole, cotacaoManager }) {

// ═══════════════════════════════════════════
// ROTAS — Cotações / Dimensionamento HVAC
// ═══════════════════════════════════════════

// POST /api/cotacoes/calcular — Calcular BTU + custos sem persistir (preview)
// SECURITY HARDENING 2 — V02
app.post('/api/cotacoes/calcular', requireRole('admin', 'superadmin', 'tech', 'financeiro'), async (req, res) => {
    try {
        const calc = cotacaoManager.calcularBTU(req.body);
        const equipSugerido = await cotacaoManager.sugerirEquipamento(calc.btu_recomendado, req.body.refrigerante);
        const custos = cotacaoManager.calcularCustos({
            custo_equipamento: equipSugerido?.preco_venda || req.body.custo_equipamento || 0,
            custo_instalacao_base: req.body.custo_instalacao || 800,
            margem_lucro_percent: req.body.margem_lucro_percent || 30,
            custo_mao_obra_hora: req.body.custo_mao_obra_hora || 80,
            horas_estimadas: req.body.horas_estimadas || 4
        });
        res.json({ success: true, data: { calculo: calc, equipamento: equipSugerido, custos } });
    } catch (e) { res.status(400).json({ success: false, error: e.message }); }
});

// POST /api/cotacoes — Criar cotação
app.post('/api/cotacoes', requireRole('admin', 'superadmin', 'tech'), async (req, res) => {
    try {
        const result = await cotacaoManager.criarCotacao(req.body);
        res.status(201).json({ success: true, data: result });
    } catch (e) { res.status(400).json({ success: false, error: e.message }); }
});

// GET /api/cotacoes — Listar com filtros
app.get('/api/cotacoes', requireRole('admin', 'superadmin', 'tech', 'financeiro'), async (req, res) => {
    try {
        const { status, cliente_id, lead_id, search, limite } = req.query;
        const rows = await cotacaoManager.listarCotacoes({ status, cliente_id, lead_id, search, limite });
        res.json({ success: true, data: rows });
    } catch (e) { res.status(500).json({ success: false, error: e.message }); }
});

// GET /api/cotacoes/stats — KPIs
app.get('/api/cotacoes/stats', requireRole('admin', 'superadmin', 'tech', 'financeiro'), async (req, res) => {
    try {
        const { since } = req.query;
        const s = await cotacaoManager.stats({ since });
        res.json({ success: true, data: s });
    } catch (e) { res.status(500).json({ success: false, error: e.message }); }
});

// GET /api/cotacoes/:id — Detalhe completo
app.get('/api/cotacoes/:id', requireRole('admin', 'superadmin', 'tech', 'financeiro'), async (req, res) => {
    try {
        const row = await cotacaoManager.obterCotacao(req.params.id);
        if (!row) return res.status(404).json({ success: false, error: 'Cotação não encontrada' });
        res.json({ success: true, data: row });
    } catch (e) { res.status(500).json({ success: false, error: e.message }); }
});

// PATCH /api/cotacoes/:id — Atualizar
app.patch('/api/cotacoes/:id', requireRole('admin', 'superadmin', 'tech'), async (req, res) => {
    try {
        const result = await cotacaoManager.atualizarCotacao(req.params.id, req.body);
        res.json({ success: true, data: result });
    } catch (e) { res.status(400).json({ success: false, error: e.message }); }
});

// POST /api/cotacoes/:id/aprovar — Aprovar cotação
app.post('/api/cotacoes/:id/aprovar', requireRole('admin', 'superadmin', 'financeiro'), async (req, res) => {
    try {
        const result = await cotacaoManager.atualizarCotacao(req.params.id, { status: 'aprovada' });
        res.json({ success: true, data: result });
    } catch (e) { res.status(400).json({ success: false, error: e.message }); }
});

// POST /api/cotacoes/:id/rejeitar — Rejeitar
app.post('/api/cotacoes/:id/rejeitar', requireRole('admin', 'superadmin', 'financeiro'), async (req, res) => {
    try {
        const { motivo } = req.body;
        const result = await cotacaoManager.atualizarCotacao(req.params.id, {
            status: 'rejeitada',
            observacoes: (motivo ? `Rejeitada: ${motivo}` : 'Rejeitada')
        });
        res.json({ success: true, data: result });
    } catch (e) { res.status(400).json({ success: false, error: e.message }); }
});

// POST /api/cotacoes/:id/gerar-contrato — Converte cotação aprovada em contrato
app.post('/api/cotacoes/:id/gerar-contrato', requireRole('admin', 'superadmin', 'financeiro'), async (req, res) => {
    // Fase 2: a cotacao aprovada vira um RASCUNHO de contrato com os itens dela (antes so mudava o status).
    try {
        const db = require('../../db/provedor');
        const tenant = req.tenantId || 'tnt_default';
        await require('../../services/contratos/catalogo').garantirCatalogo(db, tenant, require('../../services/contratos/modelos').CLAUSULAS_INICIAIS);
        const r = await require('../../services/contratos/esteira').rascunhoDaCotacao(db, tenant, req.params.id,
            { id: req.auditInfo?.userId || null, nome: req.auditInfo?.userName || null });
        res.json({ success: true, data: r, contrato_id: r.id, proximo: '/admin/contrato.html?id=' + encodeURIComponent(r.id),
            message: r.criado ? 'Rascunho de contrato criado a partir da cotação.' : 'Esta cotação já tinha um contrato: abrindo o existente.' });
    } catch (e) {
        res.status(e.status || 400).json({ success: false, error: e.message, code: e.code });
    }
});

// DELETE /api/cotacoes/:id — Excluir
app.delete('/api/cotacoes/:id', requireRole('admin', 'superadmin'), async (req, res) => {
    try {
        const r = await cotacaoManager.deletarCotacao(req.params.id);
        res.json({ success: true, data: r });
    } catch (e) { res.status(500).json({ success: false, error: e.message }); }
});

// GET /api/cotacoes/:id/bom — Lista itens do BOM
app.get('/api/cotacoes/:id/bom', requireRole('admin', 'superadmin', 'tech', 'financeiro'), async (req, res) => {
    try {
        const itens = await cotacaoManager.obterItensBOM(req.params.id);
        const cotacao = await cotacaoManager.obterCotacao(req.params.id);
        const totais = itens.reduce((acc, i) => ({
            qtd: acc.qtd + 1,
            valor: acc.valor + (i.preco_total || 0)
        }), { qtd: 0, valor: 0 });
        res.json({ success: true, data: { itens, totais, cotacao } });
    } catch (e) { res.status(500).json({ success: false, error: e.message }); }
});

// POST /api/cotacoes/:id/bom/regenerar — Regenera BOM
app.post('/api/cotacoes/:id/bom/regenerar', requireRole('admin', 'superadmin', 'tech'), async (req, res) => {
    try {
        const c = await cotacaoManager.obterCotacao(req.params.id);
        if (!c) return res.status(404).json({ success: false, error: 'Cotação não encontrada' });
        const equip = c.equipamento_sugerido_id ? { id: c.equipamento_sugerido_id, sku: c.equipamento_sugerido_nome, nome: c.equipamento_sugerido_nome, marca: '', modelo: '', preco_venda: c.custo_equipamento } : null;
        const itens = await cotacaoManager.gerarBOM(c.btu_calculado, equip);
        const qtd = await cotacaoManager.salvarItensBOM(req.params.id, itens);
        res.json({ success: true, data: { itens, total_itens: qtd } });
    } catch (e) { res.status(500).json({ success: false, error: e.message }); }
});

// GET /api/cotacoes/:id/pdf — Gera PDF da proposta
// ?format=pdf (default) → PDF binário via Playwright
// ?format=html          → HTML print-friendly (fallback)
app.get('/api/cotacoes/:id/pdf', requireRole('admin', 'superadmin', 'tech', 'financeiro'), async (req, res) => {
    try {
        const c = await cotacaoManager.obterCotacao(req.params.id);
        if (!c) return res.status(404).json({ success: false, error: 'Cotação não encontrada' });
        const itens = await cotacaoManager.obterItensBOM(req.params.id);

        const html = gerarHTMLProposta(c, itens);
        const wantPdf = (req.query.format || 'pdf').toLowerCase() === 'pdf';

        if (!wantPdf) {
            res.setHeader('Content-Type', 'text/html; charset=utf-8');
            res.setHeader('Content-Disposition', `inline; filename="proposta-${c.id.substring(0, 8)}.html"`);
            return res.send(html);
        }

        // Tenta gerar PDF real com Playwright (chromium headless)
        let browser = null;
        try {
            const { chromium } = require('playwright');
            browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
            const page = await browser.newPage();
            await page.setContent(html, { waitUntil: 'networkidle', timeout: 15000 });
            const pdfBuffer = await page.pdf({
                format: 'A4',
                printBackground: true,
                margin: { top: '15mm', right: '15mm', bottom: '15mm', left: '15mm' }
            });
            res.setHeader('Content-Type', 'application/pdf');
            res.setHeader('Content-Disposition', `inline; filename="proposta-${c.id.substring(0, 8)}.pdf"`);
            res.setHeader('Content-Length', pdfBuffer.length);
            return res.send(pdfBuffer);
        } catch (pwErr) {
            console.warn('[Cotacao PDF] Playwright falhou, fallback HTML:', pwErr.message);
            res.setHeader('Content-Type', 'text/html; charset=utf-8');
            res.setHeader('Content-Disposition', `inline; filename="proposta-${c.id.substring(0, 8)}.html"`);
            res.setHeader('X-PDF-Fallback', String(pwErr.message || 'unknown').replace(/[^\x20-\x7E]/g, '?').substring(0, 200));
            return res.send(html);
        } finally {
            if (browser) { try { await browser.close(); } catch (_) {} }
        }
    } catch (e) { res.status(500).json({ success: false, error: e.message }); }
});

// Função que gera o HTML da proposta (pronto para imprimir como PDF)
function gerarHTMLProposta(c, itens) {
    const fmtBRL = v => 'R$ ' + (v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const fmtDate = iso => iso ? new Date(iso).toLocaleDateString('pt-BR') : '—';
    const eq = c.equipamento_sugerido_nome || '—';
    const totalItens = itens.reduce((s, i) => s + (i.preco_total || 0), 0);

    return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
<meta charset="UTF-8" />
<title>Proposta Comercial - ${c.id.substring(0, 8)}</title>
<style>
  @page { size: A4; margin: 15mm; }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { font-family: -apple-system, 'Segoe UI', sans-serif; color: #14171e; padding: 40px; line-height: 1.5; font-size: 11pt; }
  .header { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 3px solid #00AEEF; padding-bottom: 20px; margin-bottom: 30px; }
  .logo { font-size: 22pt; font-weight: 800; color: #00AEEF; }
  .logo-sub { font-size: 9pt; color: #6b7280; margin-top: 2px; }
  .doc-info { text-align: right; }
  .doc-info .label { font-size: 8pt; color: #6b7280; text-transform: uppercase; letter-spacing: 0.05em; }
  .doc-info .value { font-size: 10pt; font-weight: 600; }
  h1 { font-size: 18pt; font-weight: 700; color: #14171e; margin-bottom: 8px; }
  .subtitle { color: #6b7280; font-size: 10pt; margin-bottom: 20px; }
  .section { margin-bottom: 30px; page-break-inside: avoid; }
  .section-title { font-size: 11pt; font-weight: 700; color: #00AEEF; text-transform: uppercase; letter-spacing: 0.05em; border-bottom: 1px solid #e5e7eb; padding-bottom: 8px; margin-bottom: 12px; }
  .info-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 12px 24px; }
  .info-item .label { font-size: 8pt; color: #6b7280; text-transform: uppercase; font-weight: 600; letter-spacing: 0.04em; }
  .info-item .value { font-size: 10pt; font-weight: 500; margin-top: 2px; }
  table { width: 100%; border-collapse: collapse; font-size: 10pt; }
  th { text-align: left; padding: 8px 10px; background: #f3f4f6; font-size: 8pt; text-transform: uppercase; letter-spacing: 0.04em; color: #4b5563; font-weight: 700; border-bottom: 2px solid #d1d5db; }
  td { padding: 10px; border-bottom: 1px solid #e5e7eb; }
  td.num { text-align: right; font-variant-numeric: tabular-nums; }
  .total-row { background: #f9fafb; font-weight: 700; }
  .grand-total { background: #00AEEF; color: white; font-size: 13pt; }
  .grand-total td { padding: 14px 10px; }
  .observations { background: #fef3c7; border-left: 4px solid #f59e0b; padding: 12px 16px; font-size: 9pt; color: #92400e; margin-top: 16px; }
  .footer { margin-top: 40px; padding-top: 20px; border-top: 1px solid #e5e7eb; font-size: 8pt; color: #6b7280; text-align: center; }
  .signature { margin-top: 60px; display: grid; grid-template-columns: 1fr 1fr; gap: 60px; }
  .signature-line { border-top: 1px solid #14171e; padding-top: 8px; text-align: center; font-size: 9pt; }
  @media print {
    body { padding: 0; }
    .no-print { display: none; }
  }
</style>
</head>
<body>
<div class="no-print" style="text-align:right;margin-bottom:20px">
  <button onclick="window.print()" style="padding:10px 24px;background:#00AEEF;color:white;border:none;border-radius:6px;cursor:pointer;font-size:11pt">🖨️ Salvar como PDF / Imprimir</button>
</div>

<div class="header">
  <div>
    <div class="logo">RENOSTTER</div>
    <div class="logo-sub">Climatização & Manutenção HVAC</div>
  </div>
  <div class="doc-info">
    <div class="label">Proposta Comercial</div>
    <div class="value">#${c.id.substring(0, 8).toUpperCase()}</div>
    <div class="label" style="margin-top:8px">Data</div>
    <div class="value">${fmtDate(c.created_at)}</div>
    <div class="label" style="margin-top:8px">Validade</div>
    <div class="value">${fmtDate(c.validade_em)}</div>
  </div>
</div>

<h1>${c.titulo || 'Proposta de Instalação de Ar Condicionado'}</h1>
<div class="subtitle">${c.endereco_obra || 'Endereço a definir'}</div>

<div class="section">
  <div class="section-title">Cliente</div>
  <div class="info-grid">
    <div class="info-item">
      <div class="label">Nome / Razão Social</div>
      <div class="value">${c.cliente_nome || c.contato_nome || 'A definir'}</div>
    </div>
    <div class="info-item">
      <div class="label">Contato</div>
      <div class="value">${c.contato_nome || '—'}</div>
    </div>
    <div class="info-item">
      <div class="label">E-mail</div>
      <div class="value">${c.contato_email || '—'}</div>
    </div>
    <div class="info-item">
      <div class="label">Telefone</div>
      <div class="value">${c.contato_telefone || '—'}</div>
    </div>
  </div>
</div>

<div class="section">
  <div class="section-title">Dimensionamento Técnico</div>
  <div class="info-grid">
    <div class="info-item">
      <div class="label">Tipo de Ambiente</div>
      <div class="value">${c.ambiente_tipo || '—'}</div>
    </div>
    <div class="info-item">
      <div class="label">Área</div>
      <div class="value">${c.area_m2} m²</div>
    </div>
    <div class="info-item">
      <div class="label">Pé-direito</div>
      <div class="value">${c.pe_direito_m || 2.8} m</div>
    </div>
    <div class="info-item">
      <div class="label">Pessoas / Equipamentos</div>
      <div class="value">${c.num_pessoas} / ${c.num_equipamentos_eletricos}</div>
    </div>
    <div class="info-item">
      <div class="label">BTU Recomendado</div>
      <div class="value" style="color:#00AEEF;font-weight:700">${(c.btu_calculado || 0).toLocaleString('pt-BR')} BTU</div>
    </div>
    <div class="info-item">
      <div class="label">Potência</div>
      <div class="value">${c.potencia_kw || 0} kW</div>
    </div>
    <div class="info-item">
      <div class="label">Refrigerante</div>
      <div class="value">${c.refrigerante || 'R-410A'}</div>
    </div>
    <div class="info-item">
      <div class="label">Equipamento Sugerido</div>
      <div class="value" style="font-weight:700">${eq}</div>
    </div>
  </div>
</div>

<div class="section">
  <div class="section-title">Lista de Materiais (BOM)</div>
  <table>
    <thead>
      <tr>
        <th style="width:5%">#</th>
        <th>Descrição</th>
        <th style="width:10%">SKU</th>
        <th style="width:8%">Qtd</th>
        <th style="width:8%">Un</th>
        <th style="width:15%">Preço Un.</th>
        <th style="width:15%">Total</th>
      </tr>
    </thead>
    <tbody>
      ${itens.map((i, idx) => `
        <tr>
          <td>${idx + 1}</td>
          <td>${i.descricao}<br><span style="font-size:8pt;color:#6b7280">${i.observacoes || ''}</span></td>
          <td style="font-family:monospace;font-size:9pt">${i.sku || '—'}</td>
          <td class="num">${i.quantidade}</td>
          <td>${i.unidade || 'un'}</td>
          <td class="num">${fmtBRL(i.preco_unitario)}</td>
          <td class="num" style="font-weight:600">${fmtBRL(i.preco_total)}</td>
        </tr>
      `).join('')}
      <tr class="total-row">
        <td colspan="6" class="num">Subtotal Materiais</td>
        <td class="num">${fmtBRL(totalItens)}</td>
      </tr>
      <tr>
        <td colspan="6" class="num">Mão de obra (${(c.custo_mao_obra / 80).toFixed(0)}h × R$ 80/h)</td>
        <td class="num">${fmtBRL(c.custo_mao_obra)}</td>
      </tr>
      <tr>
        <td colspan="6" class="num">Margem de lucro (${c.margem_lucro_percent}%)</td>
        <td class="num" style="color:#16a34a">${fmtBRL(c.custo_total - totalItens - c.custo_mao_obra)}</td>
      </tr>
      <tr class="grand-total">
        <td colspan="6" class="num">TOTAL GERAL</td>
        <td class="num">${fmtBRL(c.custo_total)}</td>
      </tr>
    </tbody>
  </table>
</div>

<div class="observations">
  <strong>Condições Comerciais:</strong><br>
  • Pagamento: 50% entrada + 50% na entrega<br>
  • Prazo de instalação: 5 a 10 dias úteis após aprovação<br>
  • Garantia: 12 meses no equipamento + 90 dias na instalação<br>
  • Orçamento válido até ${fmtDate(c.validade_em)}<br>
  ${c.observacoes ? '• ' + c.observacoes : ''}
</div>

<div class="signature">
  <div class="signature-line">
    <strong>${c.cliente_nome || c.contato_nome || 'Cliente'}</strong><br>
    <span style="color:#6b7280;font-size:8pt">CPF/CNPJ: _______________</span>
  </div>
  <div class="signature-line">
    <strong>Renostter Climatização</strong><br>
    <span style="color:#6b7280;font-size:8pt">CNPJ: _______________</span>
  </div>
</div>

<div class="footer">
  Renostter Climatização & Manutenção HVAC | contato@renostter.com.br | (11) 9999-9999<br>
  Proposta gerada eletronicamente em ${new Date().toLocaleString('pt-BR')}
</div>

</body>
</html>`;
}

};
