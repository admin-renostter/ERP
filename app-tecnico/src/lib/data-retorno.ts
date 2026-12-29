// Data prevista de retorno da peça (chamado em "Aguardando Peça"). Mesmas regras e mesmas mensagens do servidor
// (cora-api/services/chamados/esperaPeca.js) e da tela do navegador (js/espera-peca-ui.js): obrigatória, dia real,
// de hoje até 365 dias, contado no dia de Brasília.
// Sem dependências do React Native, para dar para testar em Node (cora-api/tests/appDataRetorno.test.js).

export const LIMITE_DIAS = 365;

const MSG_OBRIGATORIO = 'Informe a data prevista de retorno da peça.';
const MSG_INVALIDA = 'Data prevista de retorno inválida. Use o formato dd/mm/aaaa.';
const MSG_PASSADO = 'A data prevista de retorno não pode ser anterior a hoje.';
const MSG_LONGE = `A data prevista de retorno está longe demais (máximo de ${LIMITE_DIAS} dias).`;

export type Resultado = { ok: true; dia: string } | { ok: false; erro: string };

/** Dia de hoje em Brasília (AAAA-MM-DD). O Brasil não tem horário de verão desde 2019: Brasília é UTC-3 o ano todo. */
export function hojeSP(agora: number | Date = Date.now()): string {
  return new Date(new Date(agora).getTime() - 3 * 3600 * 1000).toISOString().slice(0, 10);
}

export function somarDias(dia: string, n: number): string {
  const d = new Date(dia + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** "2026-12-31" -> "31/12/2026"; qualquer outra coisa vira texto vazio. */
export function formatarDia(dia?: string | null): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(dia ?? ''));
  return m ? `${m[3]}/${m[2]}/${m[1]}` : '';
}

/** Máscara de digitação: "3112" -> "31/12", "31122026" -> "31/12/2026". Só dígitos, no máximo 8. */
export function mascaraData(texto: string): string {
  const d = String(texto ?? '').replace(/\D/g, '').slice(0, 8);
  if (d.length <= 2) return d;
  if (d.length <= 4) return `${d.slice(0, 2)}/${d.slice(2)}`;
  return `${d.slice(0, 2)}/${d.slice(2, 4)}/${d.slice(4)}`;
}

/** "31/12/2026" -> "2026-12-31"; devolve null se não for um dia que existe no calendário. */
export function lerDataBR(texto: string): string | null {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(String(texto ?? '').trim());
  if (!m) return null;
  const iso = `${m[3]}-${m[2]}-${m[1]}`;
  const d = new Date(iso + 'T12:00:00Z');
  return !isNaN(d.getTime()) && d.toISOString().slice(0, 10) === iso ? iso : null;
}

/** Valida um dia já em AAAA-MM-DD. */
export function validarDia(valor: string, agora: number | Date = Date.now()): Resultado {
  const s = String(valor ?? '').trim();
  if (!s) return { ok: false, erro: MSG_OBRIGATORIO };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return { ok: false, erro: MSG_INVALIDA };
  const d = new Date(s + 'T12:00:00Z');
  if (isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== s) return { ok: false, erro: MSG_INVALIDA };
  const hoje = hojeSP(agora);
  if (s < hoje) return { ok: false, erro: MSG_PASSADO };
  if (s > somarDias(hoje, LIMITE_DIAS)) return { ok: false, erro: MSG_LONGE };
  return { ok: true, dia: s };
}

/** Valida o que a pessoa digitou ("dd/mm/aaaa"). */
export function validarDataDigitada(texto: string, agora: number | Date = Date.now()): Resultado {
  if (!String(texto ?? '').trim()) return { ok: false, erro: MSG_OBRIGATORIO };
  const iso = lerDataBR(texto);
  if (!iso) return { ok: false, erro: MSG_INVALIDA };
  return validarDia(iso, agora);
}

/** Datas prontas para tocar, em vez de digitar. */
export function atalhos(agora: number | Date = Date.now()): { rotulo: string; dia: string }[] {
  const hoje = hojeSP(agora);
  return [
    { rotulo: 'Amanhã', dia: somarDias(hoje, 1) },
    { rotulo: '3 dias', dia: somarDias(hoje, 3) },
    { rotulo: '1 semana', dia: somarDias(hoje, 7) },
    { rotulo: '15 dias', dia: somarDias(hoje, 15) },
  ];
}

/** Texto da peça: sem espaços nas pontas, até 200 caracteres. */
export function textoPeca(valor: string): string {
  return String(valor ?? '').trim().slice(0, 200);
}
