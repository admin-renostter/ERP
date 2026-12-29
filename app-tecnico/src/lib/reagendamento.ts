// Reagendamento da visita (o técnico propõe e o cliente aceita, ou o contrário). Mesmas regras e mesmas mensagens do servidor
// (cora-api/services/chamados/reagendamento.js) e da tela do navegador (js/reagendamento-ui.js): nova data de 2 horas a 90 dias
// à frente, no horário de Brasília, com motivo. A regra de verdade fica no servidor; aqui só se evita a ida e volta.
// Sem dependências do React Native, para dar para testar em Node (cora-api/tests/appReagendamento.test.js).

export const ANTECEDENCIA_H = 2;
export const HORIZONTE_DIAS = 90;
export const MAX_MOTIVO = 300;

const OFFSET = '-03:00'; // o Brasil não tem horário de verão desde 2019: Brasília é UTC-3 o ano todo
const BRT_MS = 3 * 3600 * 1000;

export type Papel = 'tecnico' | 'cliente' | 'escritorio';

export type Pedido = {
  id: string;
  status: 'pendente' | 'aceito' | 'recusado' | 'cancelado' | 'expirado';
  novoInicio: string;
  novoFim?: string | null;
  motivo?: string | null;
  propostoPorPapel: Papel;
  propostoPorNome?: string | null;
  respostaMotivo?: string | null;
  respondidoEm?: string | null;
  expiraEm?: string | null;
};

export type Estado = {
  chamadoId: string;
  visita: { id: string; inicio: string; fim?: string | null; status: string } | null;
  pendente: Pedido | null;
  historico: Pedido[];
  podeSolicitar: boolean;
  podeResponder: boolean;
  podeCancelar: boolean;
};

export type Proposta = { inicio: string; fim?: string; motivo: string };
export type Contraproposta = { inicio: string; fim?: string; motivo?: string };
export type ResultadoProposta = { ok: true; proposta: Proposta } | { ok: false; erro: string };
export type ResultadoRecusa = { ok: true; motivo: string; contraproposta: Contraproposta | null } | { ok: false; erro: string };

export type Campos = { data: string; hora: string; fimHora?: string; motivo: string; motivoObrigatorio?: boolean };

const erro = (e: string): { ok: false; erro: string } => ({ ok: false, erro: e });

// ---------- datas (sempre no horário de Brasília) ----------

/** Máscara de digitação da hora: "1430" -> "14:30". Só dígitos, no máximo 4. */
export function mascaraHora(texto: string): string {
  const d = String(texto ?? '').replace(/\D/g, '').slice(0, 4);
  return d.length <= 2 ? d : `${d.slice(0, 2)}:${d.slice(2)}`;
}

/** Instante em "AAAA-MM-DDTHH:mm" no horário de Brasília. */
function brasilia(t: number): string {
  return new Date(t - BRT_MS).toISOString().slice(0, 16);
}

/** "31/12/2026" + "14:30" -> "2026-12-31T14:30:00-03:00"; null se a data ou a hora não existem. */
export function lerDataHoraBR(data: string, hora: string): string | null {
  const d = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(String(data ?? '').trim());
  const h = /^(\d{2}):(\d{2})$/.exec(String(hora ?? '').trim());
  if (!d || !h) return null;
  const iso = `${d[3]}-${d[2]}-${d[1]}T${h[1]}:${h[2]}:00${OFFSET}`;
  const t = new Date(iso).getTime();
  if (isNaN(t)) return null;
  return brasilia(t) === `${d[3]}-${d[2]}-${d[1]}T${h[1]}:${h[2]}` ? iso : null; // 31/02, 25h...
}

/** "2026-12-30T13:00:00Z" -> "30/12/2026 10:00"; qualquer outra coisa vira texto vazio. */
export function formatarDataHora(valor?: string | Date | null): string {
  const t = valor ? new Date(valor).getTime() : NaN;
  if (isNaN(t)) return '';
  const s = brasilia(t);
  return `${s.slice(8, 10)}/${s.slice(5, 7)}/${s.slice(0, 4)} ${s.slice(11, 16)}`;
}

/** "30/12/2026 10:00 às 12:00" (ou com as duas datas quando a visita atravessa a meia-noite). */
export function formatarJanela(inicio?: string | null, fim?: string | null): string {
  const a = formatarDataHora(inicio);
  const b = formatarDataHora(fim);
  if (!a) return '';
  if (!b) return a;
  return a.slice(0, 10) === b.slice(0, 10) ? `${a} às ${b.slice(11)}` : `${a} até ${b}`;
}

// ---------- regras: as mesmas do servidor ----------

/** Valida o que a pessoa digitou (data dd/mm/aaaa, hora hh:mm, fim opcional no mesmo dia e motivo). */
export function validarProposta(c: Campos, agora: number | Date = Date.now()): ResultadoProposta {
  const inicio = lerDataHoraBR(c.data, c.hora);
  if (!inicio) return erro('Informe a nova data e hora de início.');
  const base = new Date(agora).getTime();
  const tIni = new Date(inicio).getTime();
  if (tIni < base + ANTECEDENCIA_H * 3600000) return erro(`A nova data precisa ser daqui a pelo menos ${ANTECEDENCIA_H} horas.`);
  if (tIni > base + HORIZONTE_DIAS * 86400000) return erro(`A nova data pode ser no máximo daqui a ${HORIZONTE_DIAS} dias.`);
  let fim: string | undefined;
  if (String(c.fimHora ?? '').trim()) {
    const f = lerDataHoraBR(c.data, c.fimHora ?? '');
    if (!f) return erro('Informe o fim da visita com data e hora válidas.');
    if (new Date(f).getTime() <= tIni) return erro('O fim da visita precisa ser depois do início.');
    fim = f;
  }
  const motivo = String(c.motivo ?? '').trim().slice(0, MAX_MOTIVO);
  if (c.motivoObrigatorio !== false && motivo.length < 3) return erro('Conte o motivo do reagendamento.');
  return { ok: true, proposta: { inicio, ...(fim ? { fim } : {}), motivo } };
}

/** Recusa: motivo opcional; só vira contraproposta se a pessoa sugerir outra data, e ela passa nas mesmas regras. */
export function montarRecusa(c: Campos, agora: number | Date = Date.now()): ResultadoRecusa {
  const motivo = String(c.motivo ?? '').trim().slice(0, MAX_MOTIVO);
  if (!String(c.data ?? '').trim() && !String(c.hora ?? '').trim() && !String(c.fimHora ?? '').trim()) {
    return { ok: true, motivo, contraproposta: null };
  }
  const r = validarProposta({ ...c, motivo, motivoObrigatorio: false }, agora);
  if (!r.ok) return r;
  const { inicio, fim } = r.proposta;
  return { ok: true, motivo, contraproposta: { inicio, ...(fim ? { fim } : {}), ...(motivo ? { motivo } : {}) } };
}

// ---------- chamadas ao servidor (mesmas rotas da tela do escritório e do técnico) ----------

export const urlReagendamento = (chamadoId: string) => `/api/chamados/${encodeURIComponent(chamadoId)}/reagendamento`;
export const urlPedido = (pedidoId: string, acao: 'responder' | 'cancelar') => `/api/chamados/reagendamentos/${encodeURIComponent(pedidoId)}/${acao}`;

// ---------- textos ----------

const QUEM: Record<Papel, string> = { tecnico: 'O técnico', cliente: 'O cliente', escritorio: 'O escritório' };

/** "O cliente (Maria) propõe remarcar a visita para 31/12/2026 10:00 às 12:00. Motivo: viagem" (ou "Você propôs…"). */
export function textoPedido(p: Pedido, papel: Papel): string {
  const quem = p.propostoPorPapel === papel ? 'Você propôs' : `${QUEM[p.propostoPorPapel] ?? 'Alguém'}${p.propostoPorNome ? ` (${p.propostoPorNome})` : ''} propõe`;
  return `${quem} remarcar a visita para ${formatarJanela(p.novoInicio, p.novoFim)}.${p.motivo ? ` Motivo: ${p.motivo}` : ''}`;
}

/** Resultado do último pedido já encerrado; vazio se o mais recente ainda está em aberto ou não existe. */
export function textoUltimo(h?: Pedido | null): string {
  if (!h || h.status === 'pendente') return '';
  const rot = { aceito: 'aceito', recusado: 'recusado', cancelado: 'cancelado', expirado: 'venceu sem resposta' }[h.status];
  if (!rot) return '';
  return `Último pedido de reagendamento: ${rot}${h.respondidoEm ? ` em ${formatarDataHora(h.respondidoEm)}` : ''}.${h.respostaMotivo ? ` ${h.respostaMotivo}` : ''}`;
}

/** Só existe reagendamento enquanto o chamado está de pé. */
export function chamadoEncerrado(status?: string | null): boolean {
  return status === 'Resolvido' || status === 'Fechado' || status === 'Cancelado';
}
