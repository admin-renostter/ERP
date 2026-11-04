/**
 * Troca da DB_ENCRYPTION_KEY com re-criptografia dos dados (AES-256-GCM, mesmo
 * formato do crypto.js: iv:authTag:dados).
 *
 * Dados criptografados hoje: bancos_cadastrados.client_secret_encrypted e
 * bancos_cadastrados.webhook_secret_encrypted (credenciais dos bancos) e
 * rh_colaboradores.cpf_cifrado / salario_cifrado (RH).
 *
 * Uso (dentro do container, com as duas chaves no ambiente):
 *   DB_ENCRYPTION_KEY      = chave ATUAL
 *   DB_ENCRYPTION_KEY_NEW  = chave NOVA (≥ 32 caracteres)
 *
 *   node scripts/rotate-db-encryption-key.js            # simulação: só confere, não grava
 *   node scripts/rotate-db-encryption-key.js --apply    # re-criptografa (transação única)
 *
 * Segurança:
 *   - Nunca imprime chaves nem valores descriptografados.
 *   - Se QUALQUER valor não abrir com a chave atual, aborta sem gravar nada.
 *   - Cada valor novo é conferido (abre com a chave nova e bate com o original) antes do COMMIT.
 */
const nodeCrypto = require('crypto');

const ALG = 'aes-256-gcm';
const COLS = [
    { table: 'bancos_cadastrados', id: 'id', col: 'client_secret_encrypted' },
    { table: 'bancos_cadastrados', id: 'id', col: 'webhook_secret_encrypted' },
    { table: 'rh_colaboradores', id: 'id', col: 'cpf_cifrado' },
    { table: 'rh_colaboradores', id: 'id', col: 'salario_cifrado' },
    { table: 'rh_colaboradores', id: 'id', col: 'rg_cifrado' },
    { table: 'rh_colaboradores', id: 'id', col: 'pis_cifrado' },
    { table: 'rh_colaboradores', id: 'id', col: 'ctps_cifrado' },
];

const keyOf = (raw) => Buffer.from(String(raw), 'utf8').slice(0, 32); // igual ao crypto.js

function enc(text, key) {
    const iv = nodeCrypto.randomBytes(16);
    const c = nodeCrypto.createCipheriv(ALG, key, iv);
    const data = c.update(text, 'utf8', 'hex') + c.final('hex');
    return `${iv.toString('hex')}:${c.getAuthTag().toString('hex')}:${data}`;
}
function dec(payload, key) {
    const [iv, tag, data] = String(payload).split(':');
    if (!iv || !tag || !data) throw new Error('formato inválido');
    const d = nodeCrypto.createDecipheriv(ALG, key, Buffer.from(iv, 'hex'));
    d.setAuthTag(Buffer.from(tag, 'hex'));
    return d.update(data, 'hex', 'utf8') + d.final('utf8');
}

async function main() {
    const apply = process.argv.includes('--apply');
    const oldRaw = process.env.DB_ENCRYPTION_KEY;
    const newRaw = process.env.DB_ENCRYPTION_KEY_NEW;
    if (!oldRaw) throw new Error('DB_ENCRYPTION_KEY (atual) não está no ambiente.');
    if (apply && !newRaw) throw new Error('DB_ENCRYPTION_KEY_NEW não está no ambiente.');
    if (newRaw && Buffer.byteLength(newRaw, 'utf8') < 32) throw new Error('DB_ENCRYPTION_KEY_NEW precisa ter pelo menos 32 caracteres.');
    if (newRaw && keyOf(newRaw).equals(keyOf(oldRaw))) throw new Error('A chave nova é igual à atual.');

    const oldKey = keyOf(oldRaw);
    const newKey = newRaw ? keyOf(newRaw) : null;
    const { Pool } = require('pg');
    if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL não está no ambiente.');
    const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: process.env.PGSSLMODE === 'disable' ? false : { rejectUnauthorized: false }, max: 1 });
    const client = await pool.connect();
    let total = 0, falhas = 0;
    try {
        await client.query('BEGIN');
        for (const { table, id, col } of COLS) {
            const exists = await client.query('SELECT to_regclass($1) AS t', ['public.' + table]);
            if (!exists.rows[0].t) { console.log(`- ${table}: tabela não existe (nada a fazer)`); continue; }
            const { rows } = await client.query(`SELECT ${id} AS id, ${col} AS v FROM ${table} WHERE ${col} IS NOT NULL AND ${col} <> '' FOR UPDATE`);
            let ok = 0;
            for (const r of rows) {
                let plain;
                try { plain = dec(r.v, oldKey); } catch (e) { falhas++; console.log(`  ✗ ${table}.${col} id=${r.id}: não abre com a chave atual`); continue; }
                ok++;
                if (apply) {
                    const novo = enc(plain, newKey);
                    if (dec(novo, newKey) !== plain) throw new Error(`conferência falhou em ${table}.${col} id=${r.id}`);
                    await client.query(`UPDATE ${table} SET ${col} = $1 WHERE ${id} = $2`, [novo, r.id]);
                }
            }
            total += rows.length;
            console.log(`- ${table}.${col}: ${rows.length} valor(es), ${ok} abrem com a chave atual`);
        }
        if (falhas) throw new Error(`${falhas} valor(es) não abrem com a chave atual — nada foi gravado.`);
        if (apply) { await client.query('COMMIT'); console.log(`RESULTADO: OK — ${total} valor(es) re-criptografado(s) com a chave nova.`); }
        else { await client.query('ROLLBACK'); console.log(`RESULTADO: SIMULACAO OK — ${total} valor(es) seriam re-criptografado(s). Nada foi gravado.`); }
    } catch (e) {
        await client.query('ROLLBACK').catch(() => {});
        console.log('RESULTADO: ERRO —', e.message);
        process.exitCode = 1;
    } finally {
        client.release();
        await pool.end().catch(() => {});
    }
}

main().catch((e) => { console.log('RESULTADO: ERRO —', e.message); process.exit(1); });
