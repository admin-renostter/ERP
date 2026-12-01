// Smoke (CI): cria um banco descartável com o schema do ERP e um admin de teste.
// Escreve DATABASE_URL e a senha gerada em $GITHUB_ENV (ou imprime, fora do CI).
// Uso: TEST_DATABASE_URL=postgres://... node tests-e2e/smoke/preparar.js
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const API = path.join(__dirname, '..', '..', 'cora-api');

(async () => {
    const { prepararBanco } = require(path.join(API, 'tests', '_pg'));
    const { url } = await prepararBanco();
    const db = require(path.join(API, 'db', 'postgres'));
    await require(path.join(API, 'db', 'ensureSchema')).ensureSchema(db.dbRun);
    const bcrypt = require(path.join(API, 'node_modules', 'bcryptjs'));
    const senha = 'Smoke-' + crypto.randomBytes(9).toString('base64url') + '9!';
    await db.dbRun(
        `INSERT INTO usuarios (id, name, nome, email, role, password, must_change_password)
         VALUES ('usr_smoke', 'Smoke CI', 'Smoke CI', 'smoke@ci.local', 'superadmin', ?, 0)`,
        [bcrypt.hashSync(senha, 10)]
    );
    const linhas = `DATABASE_URL=${url}\nSMOKE_EMAIL=smoke@ci.local\nSMOKE_SENHA=${senha}\n`;
    if (process.env.GITHUB_ENV) fs.appendFileSync(process.env.GITHUB_ENV, linhas);
    else process.stdout.write(linhas);
    await db.close();
})().catch((e) => { console.error(e); process.exit(1); });
