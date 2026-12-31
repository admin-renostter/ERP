'use strict';
/**
 * Usuario com perfil Cliente <-> cadastro do cliente (tabela clientes).
 *
 * 1) Cadastro junto. A tela Usuarios, ao criar alguem com perfil Cliente sem escolher um cliente existente, abre o
 *    formulario do cliente e manda os dois no mesmo pedido. Aqui o cliente nasce primeiro; se o usuario nao puder ser
 *    criado (e-mail repetido, por exemplo), o cliente recem-criado e marcado como excluido, para nao sobrar cadastro solto.
 *    O e-mail e o responsavel do cliente sao os do usuario: nascem iguais nos dois lados.
 *
 * 2) Atualizacao automatica. O vinculo e 1 usuario para 1 cliente (usuarios.client_id). Mudou o e-mail ou o nome do
 *    responsavel de um lado, o outro acompanha. So segue o que mudou de verdade: editar o telefone do cliente nao mexe no
 *    usuario. Com 0 ou 2+ usuarios ligados ao mesmo cliente nada e sincronizado, porque nao ha como saber qual e o certo.
 *    "Nome" do usuario <-> "contato" (responsavel) do cliente; a razao social nao e tocada.
 *
 * Todas recebem `db` (dbGet/dbAll/dbRun) como primeiro argumento, como os demais servicos de dados.
 */
const ClientesDados = require('../clientes/clientesDados');
const UsuariosDados = require('./usuariosDados');
const { cpfValido, cnpjValido, soDigitos } = require('../consultaDocumentos');

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const erro = (status, message, code) => Object.assign(new Error(message), { status, code });
const txt = (v, max) => { const s = String(v == null ? '' : v).trim(); return s ? s.slice(0, max) : null; };
const norm = (e) => String(e || '').trim().toLowerCase();
const jsonDe = (s) => {
    try { const o = typeof s === 'string' ? JSON.parse(s) : s; return o && typeof o === 'object' && !Array.isArray(o) ? o : {}; } catch (_) { return {}; }
};

/** CPF 000.000.000-00 ou CNPJ 00.000.000/0000-00, do jeito que a tela de Clientes guarda. */
function formatarDoc(d) {
    if (d.length === 11) return `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}`;
    return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}`;
}

/** Valida o formulario do cliente e monta as colunas. E-mail e responsavel vem do usuario, nao do formulario. */
function montarCliente(b, usuario, agora) {
    const nome = txt(b.nome, 200);
    if (!nome) throw erro(400, 'Informe o nome ou a razão social do cliente.', 'CLIENTE_NOME');
    const digitos = soDigitos(b.cnpj_cpf);
    if (!(cpfValido(digitos) || cnpjValido(digitos))) throw erro(400, 'CPF ou CNPJ inválido. Confira os números digitados.', 'CLIENTE_DOCUMENTO');
    const fantasia = txt(b.fantasia, 200);
    const estado = txt(b.estado, 2);
    const cidade = txt(b.cidade, 100);
    const telefone = txt(b.telefone, 50);
    const celular = txt(b.celular, 50);
    const dados = {
        razaoSocial: nome, fantasia: fantasia || undefined, contato: usuario.name, cidade: cidade || undefined,
        uf: estado ? estado.toUpperCase() : undefined, createdAt: agora.toISOString(), origem: 'usuarios',
    };
    return {
        digitos,
        colunas: {
            nome, fantasia, email: norm(usuario.email), telefone, celular, cnpj_cpf: formatarDoc(digitos), status: 'ativo',
            endereco: null, cidade, estado: estado ? estado.toUpperCase() : null, cep: null, dados_json: JSON.stringify(dados),
        },
    };
}

/**
 * Cria o cliente e o usuario ligado a ele. `criarUsuario` e o UsuarioService.criarComConvite (o convite por e-mail sai dele).
 * Devolve o que o criarUsuario devolveu mais `cliente: { id, nome }`.
 */
async function criarComCliente(db, { usuario, cliente, tenantId, criadoPor, criarUsuario, novoId, agora = new Date() }) {
    if (usuario.role !== 'cliente') throw erro(400, 'O cadastro do cliente junto com o usuário só vale para o perfil Cliente.', 'PERFIL_NAO_CLIENTE');
    if (!cliente || typeof cliente !== 'object' || Array.isArray(cliente)) throw erro(400, 'Preencha os dados do cliente.', 'CLIENTE_NOME');
    const c = montarCliente(cliente, usuario, agora);
    const duplicado = await ClientesDados.porDocumento(db, tenantId, c.digitos);
    if (duplicado) throw erro(409, `Já existe um cliente com este CPF/CNPJ: ${duplicado.nome}. Escolha-o em "Cliente vinculado".`, 'CLIENTE_DUPLICADO');
    const id = novoId();
    await ClientesDados.inserir(db, { id, c: c.colunas, tenantId });
    let criado;
    try {
        criado = await criarUsuario({ name: usuario.name, email: usuario.email, role: 'cliente', id: usuario.id, tenantId, criadoPor, clientId: id });
    } catch (e) {
        try { await ClientesDados.marcarExcluido(db, id); } catch (_) { /* melhor esforco: o cliente sobra como excluido */ }
        throw e;
    }
    return { ...criado, cliente: { id, nome: c.colunas.nome } };
}

/** Usuario como estava antes da edicao (para saber o que mudou). */
function fotoDoUsuario(db, id) {
    return UsuariosDados.vinculo(db, id);
}

/**
 * Depois de editar o usuario: o que mudou de e-mail e de nome segue para o cliente ligado.
 * `antes` e fotoDoUsuario; `alteracoes` sao as colunas que a edicao gravou. Devolve o que foi feito, ou null.
 * Falha ao gravar no cliente nao desfaz a edicao do usuario: e registrada no log e a tela de Clientes continua como estava.
 */
async function sincronizarDoUsuario(db, tenantId, antes, alteracoes) {
    try {
        if (!antes || !antes.client_id) return null;
        const papel = alteracoes.role !== undefined ? alteracoes.role : antes.role;
        if (papel !== 'cliente') return null;
        if (alteracoes.client_id !== undefined && alteracoes.client_id !== antes.client_id) return null; // religou a outro cliente: nao sobrescreve os dados dele
        const ligados = await UsuariosDados.doCliente(db, antes.client_id);
        if (ligados.length !== 1 || ligados[0].id !== antes.id) return null;
        const cli = await ClientesDados.paraSincronia(db, antes.client_id, tenantId);
        if (!cli) return null;
        const colunas = {};
        const campos = [];
        if (alteracoes.email !== undefined && norm(alteracoes.email) !== norm(antes.email) && norm(alteracoes.email) !== norm(cli.email)) {
            colunas.email = norm(alteracoes.email); campos.push('email');
        }
        const nomeAntes = antes.name || antes.nome || '';
        if (alteracoes.name !== undefined && alteracoes.name !== nomeAntes) {
            const dados = jsonDe(cli.dados_json);
            if ((dados.contato || '') !== alteracoes.name) { dados.contato = alteracoes.name; colunas.dados_json = JSON.stringify(dados); campos.push('contato'); }
        }
        if (!campos.length) return null;
        await ClientesDados.atualizar(db, cli.id, colunas);
        return { sentido: 'usuario->cliente', clienteId: cli.id, usuarioId: antes.id, campos };
    } catch (e) {
        console.error('[usuario-cliente] sincronia do usuario para o cliente falhou:', e && e.message);
        return null;
    }
}

/**
 * Antes de editar o cliente: o que mudou de e-mail e de responsavel segue para o usuario ligado. Roda ANTES de gravar o
 * cliente porque pode recusar: e-mail que ja e de outro usuario (409) nao pode virar o login deste. Devolve o plano para
 * aplicarDoCliente, ou null quando nao ha nada a sincronizar.
 */
async function planejarDoCliente(db, tenantId, clienteId, corpo) {
    const ligados = await UsuariosDados.doCliente(db, clienteId);
    if (ligados.length !== 1) return null;
    const u = ligados[0];
    const cli = await ClientesDados.paraSincronia(db, clienteId, tenantId);
    if (!cli) return null;
    const alteracoes = {};
    const campos = [];
    if (corpo && corpo.email !== undefined) {
        const novo = norm(corpo.email);
        if (EMAIL_RE.test(novo) && novo !== norm(cli.email) && novo !== norm(u.email)) {
            if (await UsuariosDados.emailEmUso(db, novo, u.id)) {
                throw erro(409, 'Este e-mail já é de outro usuário do sistema. Use outro e-mail ou ajuste o outro usuário.', 'EMAIL_EM_USO');
            }
            alteracoes.email = novo; alteracoes.username = novo; campos.push('email');
        }
    }
    const contatoNovo = corpo && corpo.dados && typeof corpo.dados === 'object' ? txt(corpo.dados.contato, 200) : null;
    if (contatoNovo && contatoNovo !== txt(jsonDe(cli.dados_json).contato, 200) && contatoNovo !== (u.name || u.nome)) {
        alteracoes.name = contatoNovo; alteracoes.nome = contatoNovo; campos.push('nome');
    }
    if (!campos.length) return null;
    return { usuarioId: u.id, clienteId, alteracoes, campos };
}

/** Grava no usuario o plano de planejarDoCliente (depois de o cliente ter sido gravado). */
async function aplicarDoCliente(db, plano) {
    if (!plano) return null;
    try {
        await UsuariosDados.atualizar(db, plano.usuarioId, plano.alteracoes);
        return { sentido: 'cliente->usuario', clienteId: plano.clienteId, usuarioId: plano.usuarioId, campos: plano.campos };
    } catch (e) {
        console.error('[usuario-cliente] sincronia do cliente para o usuario falhou:', e && e.message);
        return null;
    }
}

module.exports = { criarComCliente, fotoDoUsuario, sincronizarDoUsuario, planejarDoCliente, aplicarDoCliente, formatarDoc };
