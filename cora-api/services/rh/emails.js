/**
 * E-mails do recrutamento (via Mailer/Brevo). Não citam motivos internos de reprovação.
 */
const { enviarEmail } = require('../Mailer');

const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const primeiroNome = (nome) => String(nome || '').trim().split(/\s+/)[0] || 'olá';

function moldura(corpo) {
    return `<div style="font-family:Segoe UI,Arial,sans-serif;max-width:560px;margin:0 auto;background:#0D1117;color:#E6EDF3;border:1px solid #30363D;border-radius:10px;overflow:hidden">
  <div style="padding:20px 28px;border-bottom:1px solid #30363D;font-size:18px;font-weight:700">renostter <span style="font-weight:400;color:#8B949E">Carreiras</span></div>
  <div style="padding:24px 28px;line-height:1.55;color:#C9D1D9">${corpo}</div>
  <div style="padding:14px 28px;border-top:1px solid #30363D;font-size:12px;color:#6E7681;text-align:center">Renostter Climatização — e-mail automático, não responda.</div>
</div>`;
}

function montarRecebida(candidato, vaga) {
    const subject = `Recebemos sua candidatura — ${vaga.titulo}`;
    const html = moldura(`<p style="margin:0 0 14px">Olá, <strong>${esc(primeiroNome(candidato.nome))}</strong>.</p>
    <p style="margin:0 0 14px">Recebemos sua candidatura para <strong>${esc(vaga.titulo)}</strong>. Nossa equipe vai avaliar suas informações e, se houver aderência com a vaga, entraremos em contato para as próximas etapas.</p>
    <p style="margin:0;font-size:13px;color:#8B949E">Obrigado pelo interesse em trabalhar na Renostter.</p>`);
    const text = `Olá, ${primeiroNome(candidato.nome)}.\nRecebemos sua candidatura para ${vaga.titulo}. Nossa equipe vai avaliar suas informações e, se houver aderência, entraremos em contato.\nObrigado pelo interesse na Renostter.`;
    return { subject, html, text };
}

function montarRetorno(candidato, vaga) {
    const subject = `Sua candidatura para ${vaga.titulo}`;
    const html = moldura(`<p style="margin:0 0 14px">Olá, <strong>${esc(primeiroNome(candidato.nome))}</strong>.</p>
    <p style="margin:0 0 14px">Agradecemos sua participação no processo seletivo para <strong>${esc(vaga.titulo)}</strong>. Neste momento, optamos por seguir com outros perfis.</p>
    <p style="margin:0 0 14px">Isso não diminui o seu valor profissional, e esperamos contar com você em novas oportunidades.</p>
    <p style="margin:0;font-size:13px;color:#8B949E">Desejamos sucesso na sua trajetória.</p>`);
    const text = `Olá, ${primeiroNome(candidato.nome)}.\nAgradecemos sua participação no processo seletivo para ${vaga.titulo}. Neste momento, optamos por seguir com outros perfis.\nEsperamos contar com você em novas oportunidades.`;
    return { subject, html, text };
}

function montarBancoVagaEncerrada(candidato, vaga) {
    const subject = `Sua candidatura para ${vaga.titulo}`;
    const html = moldura(`<p style="margin:0 0 14px">Olá, <strong>${esc(primeiroNome(candidato.nome))}</strong>.</p>
    <p style="margin:0 0 14px">A vaga <strong>${esc(vaga.titulo)}</strong> foi encerrada pouco antes de recebermos sua candidatura.</p>
    <p style="margin:0 0 14px">Como você autorizou, seu currículo ficou no nosso <strong>banco de talentos</strong> por até 6 meses, e podemos convidá-lo(a) para novas vagas.</p>
    <p style="margin:0;font-size:13px;color:#8B949E">Você pode pedir a exclusão dos seus dados a qualquer momento.</p>`);
    const text = `Olá, ${primeiroNome(candidato.nome)}.\nA vaga ${vaga.titulo} foi encerrada pouco antes de recebermos sua candidatura. Como você autorizou, seu currículo ficou no nosso banco de talentos por até 6 meses.`;
    return { subject, html, text };
}

const bancoTalentosVagaEncerrada = (candidato, vaga) => enviarEmail({ to: candidato.email, ...montarBancoVagaEncerrada(candidato, vaga) });
const candidaturaRecebida = (candidato, vaga) => enviarEmail({ to: candidato.email, ...montarRecebida(candidato, vaga) });
const retornoCandidato = (candidato, vaga) => enviarEmail({ to: candidato.email, ...montarRetorno(candidato, vaga) });

module.exports = { montarBancoVagaEncerrada, bancoTalentosVagaEncerrada, montarRecebida, montarRetorno, candidaturaRecebida, retornoCandidato, moldura, esc, primeiroNome };
