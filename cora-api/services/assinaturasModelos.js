/**
 * Modelos de documento para a assinatura própria. O texto usa um formato simples:
 * "# " título, "## " subtítulo, "- " item de lista, linha em branco separa parágrafos.
 */
const MODELOS = {
    'termo-encarregado': {
        titulo: 'Termo de designação de encarregado pelo tratamento de dados pessoais',
        tipo: 'lgpd',
        descricao: 'Designa o encarregado de dados (LGPD, art. 41). Assinam a Renostter e o encarregado.',
        campos: ['encarregado_nome', 'data'],
        papeis: ['Controlador (Renostter)', 'Encarregado'],
        // O texto cita o encarregado: ao trocar quem assina nesse papel, o nome no texto acompanha.
        papelDoNome: 'Encarregado',
        renomear: (conteudo, novoNome) => {
            const m = String(conteudo).match(/^- Encarregado: (.+)$/m);
            if (!m || !m[1].trim()) return conteudo;
            return String(conteudo).split(m[1].trim()).join(novoNome);
        },
        texto: ({ encarregado_nome, data }) => `# Termo de designação de encarregado pelo tratamento de dados pessoais

A Renostter Climatização, CNPJ 31.535.191/0001-10, com sede na R. do Pombo Correio, 428, Jardim dos Ipês, São Paulo/SP, CEP 08160-142 ("Controlador"), designa ${encarregado_nome} como encarregado pelo tratamento de dados pessoais, nos termos do art. 41 da Lei 13.709/2018 (LGPD) e da Resolução CD/ANPD nº 18/2024.

- Encarregado: ${encarregado_nome}
- Canal de contato: privacidade@renostter.com.br
- Data da designação: ${data}
- Vigência: por prazo indeterminado, até nova designação por escrito

## Atribuições

O encarregado atua como canal de comunicação entre a Renostter, os titulares dos dados e a Autoridade Nacional de Proteção de Dados (ANPD). Suas atribuições são:

- aceitar reclamações e comunicações dos titulares, prestar esclarecimentos e adotar providências, respondendo em até 15 dias;
- receber comunicações da ANPD e adotar providências;
- orientar colaboradores e prestadores de serviço sobre as práticas de proteção de dados pessoais;
- manter atualizados o registro das atividades de tratamento, os relatórios de impacto e o roteiro de resposta a incidentes;
- conduzir o roteiro de incidente de segurança, incluindo o aviso à ANPD e aos titulares quando houver risco relevante;
- executar as demais atribuições determinadas pelo Controlador ou previstas em normas complementares.

## Condições

- Publicidade. O nome e o contato do encarregado ficam publicados de forma clara no site da Renostter (página de privacidade) e na política de privacidade do ERP.
- Recursos. O Controlador dá ao encarregado acesso às informações, aos sistemas e ao tempo necessários para cumprir estas atribuições.
- Conflito de papéis. O encarregado não deve ocupar função que o leve a decidir sozinho sobre os dados que fiscaliza. As decisões sobre novos tratamentos de dados (por exemplo, liberar o Sellbird) ficam registradas por escrito, com a análise do encarregado.
- Substituição. O Controlador pode designar outra pessoa, física ou jurídica, por novo termo escrito; a política de privacidade é atualizada no mesmo dia.

## Assinatura

As partes assinam eletronicamente, dentro do ERP da Renostter, e reconhecem a assinatura eletrônica simples (Lei 14.063/2020) como válida para este termo.`,
    },
};

function listar() {
    return Object.entries(MODELOS).map(([chave, m]) => ({ chave, titulo: m.titulo, descricao: m.descricao, campos: m.campos, papeis: m.papeis }));
}

/**
 * Cria o documento (rascunho) a partir de um modelo.
 * body: { campos: {encarregado_nome, data}, signatarios: [{usuario_id}, ...] } na ordem dos papéis do modelo.
 */
async function criarDoModelo(db, A, chave, { tenant, criadoPor, campos = {}, signatarios = [] }) {
    const m = MODELOS[chave];
    if (!m) throw new A.ErroAssinatura('Modelo não encontrado.', 404);
    for (const c of m.campos) if (!campos[c] || !String(campos[c]).trim()) throw new A.ErroAssinatura(`Preencha o campo "${c}".`);
    if (signatarios.length !== m.papeis.length) throw new A.ErroAssinatura(`Este modelo precisa de ${m.papeis.length} signatários: ${m.papeis.join(' e ')}.`);
    return A.criar(db, {
        tenant, criadoPor, titulo: m.titulo, tipo: m.tipo, conteudo: m.texto(campos),
        signatarios: signatarios.map((s, i) => ({ ...s, papel: m.papeis[i] })),
        referencia: { tipo: 'modelo', id: chave },
    });
}

module.exports = { MODELOS, listar, criarDoModelo };
