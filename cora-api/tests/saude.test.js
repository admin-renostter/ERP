// Saúde do sistema: janelas das rotinas, falha dupla, integrações e sinais do servidor.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { disponivel, prepararBanco } = require('./_pg');

const T = disponivel ? test : test.skip;
let banco, db, Saude;
const H = 3600000, D = 24 * H;
const AGORA = Date.parse('2026-12-17T12:00:00-03:00');
const ENV_OK = { SMTP_HOST: 'smtp', SMTP_USER: 'u', CRM_API_TOKEN: 't', CRM_API_URL: 'https://crm', ATA_IA_PROVEDOR: 'anthropic', ANTHROPIC_API_KEY: 'k' };
const sonda = async () => true;

before(async () => {
    if (!disponivel) return;
    banco = await prepararBanco();
    db = require('../db/postgres');
    await require('../db/ensureSchema').ensureSchema(db.dbRun);
    Saude = require('../services/saude');
});
after(async () => { if (banco) await banco.descartar(); });

const rotina = (nome, agenda, extra = {}) => ({ nome, agenda, diaria: false, ultima: null, ultimo_sucesso: null, falhas_7d: 0, ...extra });
async function execucao(nome, status, quando, erro) {
    await db.dbRun(`INSERT INTO rotinas_execucoes (id, nome, origem, inicio, fim, status, erro) VALUES (?, ?, 'agenda', ?, ?, ?, ?)`,
        [`rx_${nome}_${quando}`, nome, quando, quando + 1000, status, erro || null]);
}
const achar = (q, id) => q.grupos.flatMap((g) => g.itens).find((i) => i.id === id);

test('janelaMs: tolerância conforme a agenda da rotina', () => {
    const S = require('../services/saude');
    assert.equal(S.janelaMs('* * * * *'), 15 * 60000);
    assert.equal(S.janelaMs('*/15 * * * *'), 45 * 60000);
    assert.equal(S.janelaMs('17 * * * *'), 150 * 60000);
    assert.equal(S.janelaMs('30 7 * * *'), 36 * H);
    assert.equal(S.janelaMs('40 7 * * 1'), 8 * D);
    assert.equal(S.janelaMs('10 8 1 * *'), 35 * D);
});

T('rotina: falha só vira "falha" na segunda execução seguida com erro', async () => {
    await execucao('rt.uma', 'ok', AGORA - 3 * H);
    await execucao('rt.uma', 'erro', AGORA - 1 * H, 'timeout no CRM');
    await execucao('rt.duas', 'erro', AGORA - 3 * H, 'sem token');
    await execucao('rt.duas', 'erro', AGORA - 1 * H, 'sem token');
    const q = await Saude.verificar(db, { agora: AGORA, env: ENV_OK, sonda, situacao: [
        rotina('rt.uma', '17 * * * *', { ultimo_sucesso: AGORA - 3 * H }),
        rotina('rt.duas', '17 * * * *'),
    ] });
    assert.equal(achar(q, 'rotina:rt.uma').estado, 'atencao');
    assert.match(achar(q, 'rotina:rt.uma').detalhe, /timeout no CRM/);
    assert.equal(achar(q, 'rotina:rt.duas').estado, 'falha');
    assert.match(achar(q, 'rotina:rt.duas').detalhe, /2 últimas execuções/);
});

T('rotina: atraso além da janela vira atenção e, em dobro, falha; sem execução é neutro', async () => {
    await execucao('rt.atraso1', 'ok', AGORA - 4 * H);
    await execucao('rt.atraso2', 'ok', AGORA - 10 * H);
    await execucao('rt.ok', 'ok', AGORA - 1 * H);
    const q = await Saude.verificar(db, { agora: AGORA, env: ENV_OK, sonda, situacao: [
        rotina('rt.atraso1', '17 * * * *', { ultimo_sucesso: AGORA - 4 * H }),   // janela 2,5 h
        rotina('rt.atraso2', '17 * * * *', { ultimo_sucesso: AGORA - 10 * H }),  // mais que o dobro
        rotina('rt.ok', '17 * * * *', { ultimo_sucesso: AGORA - 1 * H }),
        rotina('rt.nova', '17 * * * *'),
    ] });
    assert.equal(achar(q, 'rotina:rt.atraso1').estado, 'atencao');
    assert.equal(achar(q, 'rotina:rt.atraso2').estado, 'falha');
    assert.equal(achar(q, 'rotina:rt.ok').estado, 'ok');
    assert.equal(achar(q, 'rotina:rt.nova').estado, 'sem_dados');
});

T('integrações: SMTP e CRM ausentes são falha; o que não é usado fica neutro', async () => {
    const q = await Saude.verificar(db, { agora: AGORA, env: { ATA_IA_PROVEDOR: 'anthropic' }, sonda, situacao: [] });
    assert.equal(achar(q, 'integracao:E-mail de saída').estado, 'falha');
    assert.equal(achar(q, 'integracao:CRM comercial').estado, 'falha');
    assert.equal(achar(q, 'integracao:IA das atas (Anthropic)').estado, 'falha');
    assert.equal(achar(q, 'integracao:Banco (Cora)').estado, 'nao_configurado');
    assert.equal(achar(q, 'integracao:Cobrança (Asaas)').estado, 'nao_configurado');
    assert.equal(q.geral, 'falha');
    const ok = await Saude.verificar(db, { agora: AGORA, env: ENV_OK, sonda, situacao: [] });
    assert.equal(achar(ok, 'integracao:E-mail de saída').estado, 'ok');
    assert.equal(achar(ok, 'integracao:CRM comercial').estado, 'ok');
});

T('integrações: serviço local que não responde vira falha', async () => {
    const env = { ...ENV_OK, ATA_IA_PROVEDOR: 'local', ATA_IA_LOCAL_URL: 'http://ia:11434', TRANSCRICAO_URL: 'http://transcricao:8000' };
    const q = await Saude.verificar(db, { agora: AGORA, env, situacao: [], sonda: async (u) => !u.includes('transcricao') });
    assert.equal(achar(q, 'integracao:IA das atas (local)').estado, 'ok');
    assert.equal(achar(q, 'integracao:Transcrição de reuniões').estado, 'falha');
});

T('sinais do servidor: ausente é sem dados, antigo é atenção, falha informada é falha', async () => {
    await db.dbRun(`INSERT INTO saude_sinais (nome, estado, detalhe, atualizado_em) VALUES ('backup_erp', 'ok', 'Backup do ERP: último sucesso há 9 h', ?)`, [AGORA - 20 * 60000]);
    await db.dbRun(`INSERT INTO saude_sinais (nome, estado, detalhe, atualizado_em) VALUES ('backup_erp_offsite', 'ok', 'Envio', ?)`, [AGORA - 50 * H]);
    await db.dbRun(`INSERT INTO saude_sinais (nome, estado, detalhe, atualizado_em) VALUES ('deploy', 'falha', 'Deploy do commit abc1234 falhou', ?)`, [AGORA - 5 * 60000]);
    const q = await Saude.verificar(db, { agora: AGORA, env: ENV_OK, sonda, situacao: [] });
    assert.equal(achar(q, 'sinal:backup_erp').estado, 'ok');
    assert.equal(achar(q, 'sinal:backup_erp_offsite').estado, 'atencao');
    assert.equal(achar(q, 'sinal:backup_sellbird').estado, 'sem_dados');
    assert.equal(achar(q, 'sinal:deploy').estado, 'falha');
});

T('problemas: só falha e atenção, falhas primeiro', async () => {
    const p = await Saude.problemas(db, { agora: AGORA, env: ENV_OK, sonda, situacao: [rotina('rt.nova', '17 * * * *')] });
    assert.ok(p.length >= 2);
    assert.ok(p.every((i) => i.estado === 'falha' || i.estado === 'atencao'));
    assert.equal(p[0].estado, 'falha');
    assert.ok(!p.some((i) => i.id === 'rotina:rt.nova'));
});

test('resumo das 07:30: seção "Sistema com problema" com escape de HTML e contagem no assunto', () => {
    const Caixa = require('../services/financeiro/caixa');
    const proj = { minimo: 5000, data: '2026-12-30', hoje: { entradas: { valor: 0, qtd: 0 }, saidas: { valor: 0, qtd: 0 } },
        d7: { ate: '2027-01-06', entradas: { valor: 0 }, saidas: { valor: 0 }, saldo: 9000 }, d30: { ate: '2027-01-29', entradas: { valor: 0 }, saidas: { valor: 0 }, saldo: 9000 } };
    const sistema = [{ estado: 'falha', nome: 'Backup do ERP', detalhe: 'último sucesso há 50 h <b>' }, { estado: 'atencao', nome: 'crm.avisos', detalhe: 'Falhou em 17/12' }];
    const m = Caixa.montarEmail({ saldo: null, proj, devedores: [], dias: 5, consulta: [], sistema });
    assert.match(m.html, /Sistema com problema \(2\)/);
    assert.match(m.html, /admin\/saude\.html/);
    assert.ok(!m.html.includes('<b>'), 'detalhe deve ir escapado');
    assert.match(m.subject, /2 problema\(s\) no sistema/);
    assert.match(m.text, /FALHA: Backup do ERP/);
    const sem = Caixa.montarEmail({ saldo: null, proj, devedores: [], dias: 5, consulta: [] });
    assert.ok(!/Sistema com problema/.test(sem.html));
});
