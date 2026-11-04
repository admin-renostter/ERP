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

// Versão 1 (antes dos dados de qualificação): atualizada para a atual se ninguém a editou
const CLT_V1 = CLT;
const PJ_V1 = PJ;
const CLT_V2 = CLT.replace('<p><strong>EMPREGADO(A):</strong> {{colaborador.nome}}, inscrito(a) no CPF sob o nº {{colaborador.cpf_fmt}}, e-mail {{colaborador.email}}.</p>', '<p><strong>EMPREGADO(A):</strong> {{colaborador.nome}}, {{colaborador.nacionalidade}}, {{colaborador.estado_civil}}, portador(a) do RG nº {{colaborador.rg}}, inscrito(a) no CPF sob o nº {{colaborador.cpf_fmt}}, PIS/NIS nº {{colaborador.pis}}, CTPS nº {{colaborador.ctps}}, residente em {{colaborador.endereco}}, e-mail {{colaborador.email}}.</p>');
const PJ_V2 = PJ.replace('<p><strong>CONTRATADO(A):</strong> {{colaborador.nome}}, inscrito(a) no CPF sob o nº {{colaborador.cpf_fmt}}, e-mail {{colaborador.email}}.</p>', '<p><strong>CONTRATADO(A):</strong> {{colaborador.nome}}, {{colaborador.nacionalidade}}, {{colaborador.estado_civil}}, portador(a) do RG nº {{colaborador.rg}}, inscrito(a) no CPF sob o nº {{colaborador.cpf_fmt}}, residente em {{colaborador.endereco}}, e-mail {{colaborador.email}}.</p>');

// ───────────── Versão 3 (nov/2026): jornada pela EC 141/2026, NR-1, Lei 14.457/2022; Freelancer e Estágio ─────────────
const QUALIF = '{{colaborador.nome}}, {{colaborador.nacionalidade}}, {{colaborador.estado_civil}}, portador(a) do RG nº {{colaborador.rg}}, inscrito(a) no CPF sob o nº {{colaborador.cpf_fmt}}';
const EMPRESA = '{{empresa.nome}}, inscrita no CNPJ sob o nº {{empresa.cnpj}}, com sede em {{empresa.endereco}}, {{empresa.cidade}}/{{empresa.estado}}';
const ASSINATURAS = (a, b) => `<p>{{empresa.cidade}}, {{hoje_extenso}}.</p>
<p>______________________________<br>{{empresa.nome}} — ${a}</p>
<p>______________________________<br>{{colaborador.nome}} — ${b}</p>`;

const CLT_V3 = `${AVISO}
<h1>CONTRATO INDIVIDUAL DE TRABALHO POR PRAZO INDETERMINADO, COM PERÍODO DE EXPERIÊNCIA</h1>
<p><strong>EMPREGADORA:</strong> ${EMPRESA}.</p>
<p><strong>EMPREGADO(A):</strong> ${QUALIF}, PIS/NIS nº {{colaborador.pis}}, CTPS (digital) nº {{colaborador.ctps}}, residente em {{colaborador.endereco}}, e-mail {{colaborador.email}}.</p>
<p>As partes celebram este contrato, regido pela Consolidação das Leis do Trabalho (CLT), pela Constituição Federal (art. 7º) e pela convenção ou acordo coletivo da categoria, nas cláusulas seguintes.</p>
<h2>Cláusula 1ª — Função</h2>
<p>O(A) EMPREGADO(A) é admitido(a) na função de {{colaborador.cargo}}, na área de {{colaborador.area}}, obrigando-se a executar as atividades inerentes ao cargo e outras compatíveis com sua condição pessoal (CLT, art. 456, parágrafo único).</p>
<h2>Cláusula 2ª — Admissão e experiência</h2>
<p>A admissão ocorre em {{colaborador.admissao_fmt}}. Os primeiros 45 (quarenta e cinco) dias são período de experiência, prorrogável uma única vez por até igual período, sem ultrapassar 90 (noventa) dias (CLT, arts. 445, parágrafo único, e 451). Encerrada a experiência sem manifestação das partes, o contrato passa a vigorar por prazo indeterminado.</p>
<h2>Cláusula 3ª — Remuneração</h2>
<p>O(A) EMPREGADO(A) receberá salário mensal de {{colaborador.salario}}, pago até o 5º (quinto) dia útil do mês seguinte (CLT, art. 459, § 1º), por depósito em conta de sua titularidade, com os descontos legais e os autorizados por escrito. A remuneração não será inferior ao salário mínimo nacional nem ao piso da categoria, e respeitará a igualdade salarial entre mulheres e homens na mesma função (Lei nº 14.611/2023).</p>
<h2>Cláusula 4ª — Jornada e descanso</h2>
<p>A jornada observará o limite constitucional vigente (CF, art. 7º, XIII, com a redação da Emenda Constitucional nº 141/2026): até 42 (quarenta e duas) horas semanais a partir da vigência da primeira etapa da emenda e até 40 (quarenta) horas semanais a partir da segunda etapa, sem redução do salário. O trabalho será distribuído em até 5 (cinco) dias por semana, com 2 (dois) dias de descanso semanal remunerado, um deles preferencialmente aos domingos, e intervalo para repouso e alimentação conforme a CLT (art. 71). Horas extras, quando autorizadas, serão pagas com adicional mínimo de 50% ou compensadas por banco de horas na forma da lei e da norma coletiva.</p>
<h2>Cláusula 5ª — Local de trabalho</h2>
<p>As atividades serão prestadas na sede da EMPREGADORA e nos locais dos clientes atendidos, podendo haver deslocamentos inerentes à função, com reembolso das despesas de viagem quando houver.</p>
<h2>Cláusula 6ª — Saúde e segurança</h2>
<p>O(A) EMPREGADO(A) usará os equipamentos de proteção individual fornecidos gratuitamente, cumprirá as normas regulamentadoras aplicáveis (em especial NR-6, NR-10 e NR-35, quando exigidas) e manterá válidos o ASO e os certificados da função. A EMPREGADORA mantém o gerenciamento de riscos ocupacionais, inclusive os fatores psicossociais (NR-1), e canal para denúncias de assédio e outras formas de violência no trabalho, com apuração e sigilo (Lei nº 14.457/2022). Recusar o uso de EPI sem justificativa constitui falta (CLT, art. 158, parágrafo único).</p>
<h2>Cláusula 7ª — Descontos por danos</h2>
<p>Em caso de dano causado pelo(a) EMPREGADO(A), o desconto é permitido quando houver dolo ou, havendo culpa, mediante concordância por escrito (CLT, art. 462, § 1º).</p>
<h2>Cláusula 8ª — Sigilo e dados pessoais</h2>
<p>O(A) EMPREGADO(A) manterá sigilo sobre informações da EMPREGADORA e de seus clientes durante e após o contrato. Os dados pessoais das partes serão tratados para a execução deste contrato e o cumprimento de obrigações legais (eSocial, FGTS Digital, saúde e segurança), na forma da Lei nº 13.709/2018 (LGPD).</p>
<h2>Cláusula 9ª — Disposições gerais</h2>
<p>Aplicam-se a este contrato a CLT, a norma coletiva da categoria e o regulamento interno da EMPREGADORA, entregue ao(à) EMPREGADO(A). Alterações só valem por escrito e sem prejuízo ao(à) EMPREGADO(A) (CLT, art. 468). Fica eleito o foro da Justiça do Trabalho competente.</p>
${ASSINATURAS('EMPREGADORA', 'EMPREGADO(A)')}`;

const PJ_V3 = `${AVISO}
<h1>CONTRATO DE PRESTAÇÃO DE SERVIÇOS — PESSOA JURÍDICA</h1>
<p><strong>CONTRATANTE:</strong> ${EMPRESA}.</p>
<p><strong>CONTRATADA:</strong> pessoa jurídica representada por ${QUALIF}, residente em {{colaborador.endereco}}, e-mail {{colaborador.email}}, CNPJ da contratada nº {{contrato.cnpj_contratada}}.</p>
<p>As partes celebram este contrato, regido pelos arts. 593 a 609 do Código Civil, nas cláusulas seguintes.</p>
<h2>Cláusula 1ª — Objeto</h2>
<p>A CONTRATADA prestará serviços de {{colaborador.cargo}}, na área de {{colaborador.area}}, assim descritos: {{contrato.escopo}}. A CONTRATADA define a forma de execução, com autonomia técnica, sem subordinação, controle de jornada ou exclusividade, podendo atender outros clientes.</p>
<h2>Cláusula 2ª — Vigência e rescisão</h2>
<p>O contrato vigora a partir de {{colaborador.admissao_fmt}}, por prazo indeterminado, e pode ser rescindido por qualquer parte com aviso de 30 (trinta) dias, ou de imediato em caso de descumprimento grave.</p>
<h2>Cláusula 3ª — Preço e pagamento</h2>
<p>Pelos serviços, a CONTRATANTE pagará {{colaborador.salario}} ({{contrato.forma_pagamento}}), mediante nota fiscal, em até 10 (dez) dias do recebimento, com as retenções tributárias legais.</p>
<h2>Cláusula 4ª — Obrigações da contratada</h2>
<p>Executar os serviços com qualidade e segurança, observando as normas técnicas e regulamentadoras aplicáveis (incluindo NR-10 e NR-35, quando exigidas), fornecer seus equipamentos de trabalho e responder pelos tributos, encargos e pessoal próprio.</p>
<h2>Cláusula 5ª — Sigilo e dados</h2>
<p>A CONTRATADA manterá sigilo sobre informações da CONTRATANTE e de seus clientes e tratará dados pessoais somente para a execução deste contrato, conforme a Lei nº 13.709/2018 (LGPD).</p>
<h2>Cláusula 6ª — Inexistência de vínculo</h2>
<p>Este contrato não gera vínculo empregatício. A relação deve ser executada de forma compatível com a autonomia aqui prevista; a prestação com pessoalidade, subordinação e habitualidade descaracteriza este contrato.</p>
<h2>Cláusula 7ª — Foro</h2>
<p>Fica eleito o foro da comarca de {{empresa.cidade}}/{{empresa.estado}}.</p>
${ASSINATURAS('CONTRATANTE', 'CONTRATADA')}`;

const FREELA = `${AVISO}
<h1>CONTRATO DE PRESTAÇÃO DE SERVIÇOS AUTÔNOMOS (FREELANCER)</h1>
<p><strong>CONTRATANTE:</strong> ${EMPRESA}.</p>
<p><strong>CONTRATADO(A):</strong> ${QUALIF}, residente em {{colaborador.endereco}}, e-mail {{colaborador.email}}, profissional autônomo(a).</p>
<p>As partes celebram este contrato, regido pelos arts. 593 a 609 do Código Civil e pelo art. 442-B da CLT, nas cláusulas seguintes.</p>
<h2>Cláusula 1ª — Objeto</h2>
<p>O(A) CONTRATADO(A) prestará os seguintes serviços, na área de {{colaborador.area}} ({{colaborador.cargo}}): {{contrato.escopo}}.</p>
<h2>Cláusula 2ª — Autonomia</h2>
<p>O(A) CONTRATADO(A) atua com autonomia, sem exclusividade, subordinação ou controle de horário, organizando o próprio trabalho e podendo recusar demandas e atender outros contratantes. Nos termos do art. 442-B da CLT, a contratação de autônomo, cumpridas as formalidades legais, afasta a qualidade de empregado.</p>
<h2>Cláusula 3ª — Prazo</h2>
<p>Os serviços começam em {{colaborador.admissao_fmt}} e devem ser concluídos até {{contrato.prazo}}, podendo o prazo ser prorrogado por escrito.</p>
<h2>Cláusula 4ª — Preço e pagamento</h2>
<p>A CONTRATANTE pagará {{colaborador.salario}} ({{contrato.forma_pagamento}}), após a entrega e o aceite dos serviços, mediante recibo de pagamento a autônomo (RPA) ou nota fiscal, com as retenções legais (INSS e, quando devidos, ISS e IRRF).</p>
<h2>Cláusula 5ª — Responsabilidades</h2>
<p>O(A) CONTRATADO(A) usa seus próprios instrumentos de trabalho, observa as normas de segurança aplicáveis à atividade (incluindo NR-10 e NR-35, quando exigidas, com certificados válidos) e responde pelos serviços prestados. A CONTRATANTE fornece as informações e acessos necessários.</p>
<h2>Cláusula 6ª — Sigilo e dados</h2>
<p>O(A) CONTRATADO(A) manterá sigilo sobre informações da CONTRATANTE e de seus clientes e tratará dados pessoais apenas para executar os serviços, conforme a Lei nº 13.709/2018 (LGPD).</p>
<h2>Cláusula 7ª — Rescisão</h2>
<p>Qualquer parte pode encerrar o contrato com aviso de 7 (sete) dias, pagando-se os serviços já entregues e aceitos.</p>
<h2>Cláusula 8ª — Foro</h2>
<p>Fica eleito o foro da comarca de {{empresa.cidade}}/{{empresa.estado}}.</p>
${ASSINATURAS('CONTRATANTE', 'CONTRATADO(A)')}`;

const ESTAGIO = `${AVISO}
<h1>TERMO DE COMPROMISSO DE ESTÁGIO</h1>
<p>Termo celebrado com base na Lei nº 11.788/2008, entre:</p>
<p><strong>PARTE CONCEDENTE:</strong> ${EMPRESA}, neste ato representada por seu responsável legal.</p>
<p><strong>ESTAGIÁRIO(A):</strong> ${QUALIF}, residente em {{colaborador.endereco}}, e-mail {{colaborador.email}}, regularmente matriculado(a) no curso de {{contrato.curso}}, {{contrato.periodo}}, matrícula nº {{contrato.matricula}}.</p>
<p><strong>INSTITUIÇÃO DE ENSINO:</strong> {{contrato.instituicao_nome}}, CNPJ nº {{contrato.instituicao_cnpj}}, com sede em {{contrato.instituicao_endereco}}, representada por {{contrato.instituicao_representante}}.</p>
<h2>Cláusula 1ª — Objeto e natureza</h2>
<p>Este termo regula o estágio {{contrato.modalidade}} do(a) ESTAGIÁRIO(A), ato educativo supervisionado que visa à preparação para o trabalho produtivo, sem vínculo empregatício de qualquer natureza, desde que cumpridos os requisitos do art. 3º da Lei nº 11.788/2008.</p>
<h2>Cláusula 2ª — Vigência</h2>
<p>O estágio vigora de {{colaborador.admissao_fmt}} a {{contrato.vigencia_fim}}, podendo ser prorrogado por termo aditivo, sem exceder 2 (dois) anos na mesma parte concedente, salvo para estagiário(a) com deficiência (art. 11).</p>
<h2>Cláusula 3ª — Jornada</h2>
<p>A jornada será de {{contrato.jornada_diaria}} horas diárias ({{contrato.horario}}), compatível com as atividades escolares e limitada a 6 (seis) horas diárias e 30 (trinta) horas semanais (art. 10, II), reduzida pelo menos à metade nos períodos de avaliação informados pela instituição de ensino (art. 10, § 2º).</p>
<h2>Cláusula 4ª — Plano de atividades</h2>
<p>O(A) ESTAGIÁRIO(A) desenvolverá, na área de {{colaborador.area}}, as seguintes atividades, compatíveis com o curso: {{contrato.atividades}}. O plano de atividades integra este termo e será incorporado por aditivo quando alterado (art. 7º, parágrafo único).</p>
<h2>Cláusula 5ª — Bolsa e auxílio-transporte</h2>
<p>A PARTE CONCEDENTE pagará bolsa mensal de {{colaborador.salario}} e auxílio-transporte de {{contrato.auxilio_transporte}}, obrigatórios no estágio não obrigatório (art. 12). A bolsa e os benefícios concedidos não caracterizam vínculo empregatício (art. 12, § 1º).</p>
<h2>Cláusula 6ª — Seguro</h2>
<p>O(A) ESTAGIÁRIO(A) está coberto(a) por seguro contra acidentes pessoais, apólice nº {{contrato.apolice}}, da seguradora {{contrato.seguradora}}, com valor compatível com o mercado (art. 9º, IV).</p>
<h2>Cláusula 7ª — Recesso</h2>
<p>A cada 1 (um) ano de estágio, o(a) ESTAGIÁRIO(A) terá 30 (trinta) dias de recesso, preferencialmente nas férias escolares, remunerado quando houver bolsa, e proporcional se o estágio durar menos de um ano (art. 13).</p>
<h2>Cláusula 8ª — Obrigações da parte concedente</h2>
<p>Oferecer instalações adequadas à aprendizagem; indicar como supervisor(a) {{contrato.supervisor}}, funcionário(a) com formação ou experiência na área, para orientar até 10 (dez) estagiários simultaneamente; aplicar as normas de saúde e segurança do trabalho (art. 14); enviar à instituição de ensino, a cada 6 (seis) meses, relatório de atividades com vista do(a) ESTAGIÁRIO(A); e entregar, no desligamento, o termo de realização do estágio (art. 9º).</p>
<h2>Cláusula 9ª — Obrigações da instituição de ensino</h2>
<p>Avaliar a adequação das instalações; indicar como orientador(a) o(a) professor(a) {{contrato.orientador}}; exigir relatório periódico, em prazo não superior a 6 (seis) meses; e comunicar à parte concedente as datas de avaliações escolares (art. 7º).</p>
<h2>Cláusula 10ª — Obrigações do(a) estagiário(a)</h2>
<p>Cumprir o plano de atividades e as normas internas da parte concedente, manter sigilo sobre informações a que tiver acesso, tratar dados pessoais conforme a LGPD, elaborar os relatórios de estágio e comunicar de imediato a conclusão, o trancamento ou o abandono do curso.</p>
<h2>Cláusula 11ª — Desligamento</h2>
<p>O estágio termina automaticamente ao fim da vigência, pela conclusão, trancamento ou abandono do curso, ou a qualquer tempo por iniciativa de qualquer das partes, mediante comunicação escrita às demais.</p>
<h2>Cláusula 12ª — Foro</h2>
<p>Fica eleito o foro da comarca de {{empresa.cidade}}/{{empresa.estado}}.</p>
<p>{{empresa.cidade}}, {{hoje_extenso}}.</p>
<p>______________________________<br>{{empresa.nome}} — PARTE CONCEDENTE</p>
<p>______________________________<br>{{colaborador.nome}} — ESTAGIÁRIO(A)</p>
<p>______________________________<br>{{contrato.instituicao_nome}} — INSTITUIÇÃO DE ENSINO</p>`;

const MODELOS = {
    clt: { slug: 'rh-contrato-clt', nome: 'Contrato de Trabalho (CLT)', html: CLT_V3, anteriores: [CLT_V1, CLT_V2] },
    pj: { slug: 'rh-contrato-pj', nome: 'Contrato de Prestação de Serviços (PJ)', html: PJ_V3, anteriores: [PJ_V1, PJ_V2] },
    freelancer: { slug: 'rh-contrato-freelancer', nome: 'Contrato de Serviços Autônomos (Freelancer)', html: FREELA, anteriores: [] },
    estagio: { slug: 'rh-termo-estagio', nome: 'Termo de Compromisso de Estágio', html: ESTAGIO, anteriores: [] },
};

/** Cria os modelos se ainda não existirem; atualiza o modelo-base não editado (não sobrescreve edições). */
async function garantirModelos(db) {
    for (const m of Object.values(MODELOS)) {
        const existe = await db.dbGet(`SELECT id, html_content FROM contract_templates WHERE slug = ?`, [m.slug]);
        if (existe) {
            // modelo-base ainda sem edição: passa para a versão nova; editado por alguém, fica como está
            if (m.anteriores.includes(existe.html_content)) {
                await db.dbRun(`UPDATE contract_templates SET html_content = ?, versao = COALESCE(versao, 1) + 1, updated_at = CURRENT_TIMESTAMP WHERE id = ?`, [m.html, existe.id]);
            }
            continue;
        }
        await db.dbRun(`INSERT INTO contract_templates (id, slug, nome, descricao, categoria, tipo_contrato, html_content, ativo, created_by)
            VALUES (?, ?, ?, ?, 'rh', ?, ?, 1, 'system')`,
            ['tpl_' + crypto.randomBytes(6).toString('hex'), m.slug, m.nome, 'Modelo-base do RH — revisar com advogado/contador.', Object.keys(MODELOS).find((k) => MODELOS[k] === m), m.html]);
    }
}

module.exports = { MODELOS, garantirModelos };
