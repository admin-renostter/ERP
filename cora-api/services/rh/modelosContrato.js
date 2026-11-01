/**
 * Modelos-base de contrato do RH (Fase 3b). Ficam em contract_templates (categoria "rh") e são
 * editáveis na tela de modelos do ERP. TEXTO-BASE: revisar com advogado/contador antes de usar.
 */
const crypto = require('crypto');

const AVISO = '<p class="aviso">MODELO-BASE — revisar com advogado/contador antes de usar. Edite este texto em Contratos → Modelos.</p>';

const CLT = `${AVISO}
<h1>CONTRATO INDIVIDUAL DE TRABALHO</h1>
<p><strong>EMPREGADORA:</strong> {{empresa.nome}}, inscrita no CNPJ sob o nº {{empresa.cnpj}}, com sede em {{empresa.endereco}}, {{empresa.cidade}}/{{empresa.estado}}.</p>
<p><strong>EMPREGADO(A):</strong> {{colaborador.nome}}, inscrito(a) no CPF sob o nº {{colaborador.cpf_fmt}}, e-mail {{colaborador.email}}.</p>
<p>As partes acima identificadas celebram o presente Contrato Individual de Trabalho, regido pela Consolidação das Leis do Trabalho (CLT), mediante as cláusulas a seguir.</p>
<h2>Cláusula 1ª — Função</h2>
<p>O(A) EMPREGADO(A) é admitido(a) para exercer a função de {{colaborador.cargo}}, na área de {{colaborador.area}}, obrigando-se a executar as atividades inerentes ao cargo e outras compatíveis com sua condição pessoal.</p>
<h2>Cláusula 2ª — Admissão e período de experiência</h2>
<p>A admissão ocorre em {{colaborador.admissao_fmt}}. Os primeiros 45 (quarenta e cinco) dias constituem período de experiência, prorrogável uma única vez por igual período, nos termos do art. 445, parágrafo único, da CLT.</p>
<h2>Cláusula 3ª — Remuneração</h2>
<p>Pelo trabalho, o(a) EMPREGADO(A) receberá a remuneração mensal de {{colaborador.salario}}, paga até o 5º (quinto) dia útil do mês subsequente, sujeita aos descontos legais.</p>
<h2>Cláusula 4ª — Jornada</h2>
<p>A jornada de trabalho será de até 44 (quarenta e quatro) horas semanais, conforme escala definida pela EMPREGADORA, respeitados os intervalos legais.</p>
<h2>Cláusula 5ª — Local de trabalho</h2>
<p>As atividades serão realizadas na sede da EMPREGADORA e nos endereços dos clientes atendidos, podendo haver deslocamentos inerentes à função.</p>
<h2>Cláusula 6ª — Segurança e saúde</h2>
<p>O(A) EMPREGADO(A) compromete-se a usar os equipamentos de proteção individual fornecidos, a cumprir as normas regulamentadoras aplicáveis (como NR-10 e NR-35, quando exigidas) e a manter válidos os certificados e o ASO.</p>
<h2>Cláusula 7ª — Sigilo e dados</h2>
<p>O(A) EMPREGADO(A) manterá sigilo sobre informações da EMPREGADORA e de seus clientes e tratará dados pessoais apenas conforme as instruções da EMPREGADORA e a Lei nº 13.709/2018 (LGPD).</p>
<h2>Cláusula 8ª — Disposições gerais</h2>
<p>Aplicam-se a este contrato as normas da CLT, a convenção coletiva da categoria e o regulamento interno da EMPREGADORA. Fica eleito o foro da comarca de {{empresa.cidade}}/{{empresa.estado}}.</p>
<p>{{empresa.cidade}}, {{hoje_extenso}}.</p>
<p>______________________________<br>{{empresa.nome}} — EMPREGADORA</p>
<p>______________________________<br>{{colaborador.nome}} — EMPREGADO(A)</p>`;

const PJ = `${AVISO}
<h1>CONTRATO DE PRESTAÇÃO DE SERVIÇOS</h1>
<p><strong>CONTRATANTE:</strong> {{empresa.nome}}, inscrita no CNPJ sob o nº {{empresa.cnpj}}, com sede em {{empresa.endereco}}, {{empresa.cidade}}/{{empresa.estado}}.</p>
<p><strong>CONTRATADO(A):</strong> {{colaborador.nome}}, inscrito(a) no CPF sob o nº {{colaborador.cpf_fmt}}, e-mail {{colaborador.email}}.</p>
<p>As partes celebram o presente Contrato de Prestação de Serviços, regido pelos arts. 593 e seguintes do Código Civil, mediante as cláusulas a seguir.</p>
<h2>Cláusula 1ª — Objeto</h2>
<p>O(A) CONTRATADO(A) prestará serviços de {{colaborador.cargo}}, na área de {{colaborador.area}}, com autonomia técnica e sem subordinação, conforme demandas acordadas entre as partes.</p>
<h2>Cláusula 2ª — Vigência</h2>
<p>O contrato vigora a partir de {{colaborador.admissao_fmt}}, por prazo indeterminado, podendo ser rescindido por qualquer das partes mediante aviso prévio de 30 (trinta) dias.</p>
<h2>Cláusula 3ª — Remuneração</h2>
<p>Pelos serviços, o(a) CONTRATADO(A) receberá {{colaborador.salario}} mensais, mediante emissão de nota fiscal, com pagamento em até 10 (dez) dias após o recebimento.</p>
<h2>Cláusula 4ª — Obrigações do(a) contratado(a)</h2>
<p>Executar os serviços com qualidade e segurança, observando as normas técnicas e regulamentadoras aplicáveis, e responder pelos tributos e encargos decorrentes de sua atividade.</p>
<h2>Cláusula 5ª — Sigilo e dados</h2>
<p>O(A) CONTRATADO(A) manterá sigilo sobre informações da CONTRATANTE e de seus clientes e tratará dados pessoais conforme a Lei nº 13.709/2018 (LGPD).</p>
<h2>Cláusula 6ª — Inexistência de vínculo</h2>
<p>Este contrato não gera vínculo empregatício entre as partes.</p>
<h2>Cláusula 7ª — Foro</h2>
<p>Fica eleito o foro da comarca de {{empresa.cidade}}/{{empresa.estado}}.</p>
<p>{{empresa.cidade}}, {{hoje_extenso}}.</p>
<p>______________________________<br>{{empresa.nome}} — CONTRATANTE</p>
<p>______________________________<br>{{colaborador.nome}} — CONTRATADO(A)</p>`;

const MODELOS = {
    clt: { slug: 'rh-contrato-clt', nome: 'Contrato de Trabalho (CLT)', html: CLT },
    pj: { slug: 'rh-contrato-pj', nome: 'Contrato de Prestação de Serviços (PJ)', html: PJ },
};

/** Cria os dois modelos se ainda não existirem (não sobrescreve edições). */
async function garantirModelos(db) {
    for (const m of Object.values(MODELOS)) {
        const existe = await db.dbGet(`SELECT id FROM contract_templates WHERE slug = ?`, [m.slug]);
        if (existe) continue;
        await db.dbRun(`INSERT INTO contract_templates (id, slug, nome, descricao, categoria, tipo_contrato, html_content, ativo, created_by)
            VALUES (?, ?, ?, ?, 'rh', ?, ?, 1, 'system')`,
            ['tpl_' + crypto.randomBytes(6).toString('hex'), m.slug, m.nome, 'Modelo-base do RH — revisar com advogado/contador.', m.slug.endsWith('clt') ? 'clt' : 'pj', m.html]);
    }
}

module.exports = { MODELOS, garantirModelos };
