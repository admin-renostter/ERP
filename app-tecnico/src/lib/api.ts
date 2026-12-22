// Cliente da API do ERP: manda o token, renova sozinho quando vence e separa "sem rede" de "recusado".
import * as SecureStore from 'expo-secure-store';

import { API_URL } from '@/config';

const K_ACCESS = 'renostter_access';
const K_REFRESH = 'renostter_refresh';
const K_DEVICE = 'renostter_device';

export class ApiError extends Error {
  status: number;
  code?: string;
  constructor(mensagem: string, status: number, code?: string) {
    super(mensagem);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
  get semRede() {
    return this.status === 0;
  }
}

export const tokens = {
  access: () => SecureStore.getItemAsync(K_ACCESS),
  refresh: () => SecureStore.getItemAsync(K_REFRESH),
  device: () => SecureStore.getItemAsync(K_DEVICE),
  async guardar(access: string, refresh?: string, device?: string) {
    await SecureStore.setItemAsync(K_ACCESS, access);
    if (refresh) await SecureStore.setItemAsync(K_REFRESH, refresh);
    if (device) await SecureStore.setItemAsync(K_DEVICE, device);
  },
  async limpar() {
    await SecureStore.deleteItemAsync(K_ACCESS);
    await SecureStore.deleteItemAsync(K_REFRESH); // o deviceToken fica: marca este aparelho como conhecido
  },
};

// Avisa a tela quando a sessão acabou de vez (refresh recusado), para voltar ao login.
let aoExpirar: (() => void) | null = null;
export function aoSessaoExpirar(fn: (() => void) | null) {
  aoExpirar = fn;
}

type Renovou = 'ok' | 'negado' | 'rede';
let renovando: Promise<Renovou> | null = null;

async function renovar(): Promise<Renovou> {
  const refresh = await tokens.refresh();
  if (!refresh) return 'negado';
  try {
    const r = await fetch(`${API_URL}/api/auth/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken: refresh }),
    });
    if (r.status === 401 || r.status === 403) return 'negado';
    if (!r.ok) return 'rede'; // erro do servidor: tenta de novo mais tarde, sem sair da conta
    const j = await r.json();
    if (!j.accessToken) return 'negado';
    await tokens.guardar(j.accessToken, j.refreshToken);
    return 'ok';
  } catch {
    return 'rede';
  }
}

function renovarUmaVez(): Promise<Renovou> {
  if (!renovando) renovando = renovar().finally(() => (renovando = null));
  return renovando;
}

type Opcoes = { metodo?: 'GET' | 'POST' | 'PATCH' | 'DELETE'; corpo?: unknown; autenticado?: boolean };

export async function api<T = unknown>(caminho: string, op: Opcoes = {}): Promise<T> {
  const { metodo = 'GET', corpo, autenticado = true } = op;
  const enviar = async () => {
    const t = autenticado ? await tokens.access() : null;
    return fetch(`${API_URL}${caminho}`, {
      method: metodo,
      headers: { 'Content-Type': 'application/json', ...(t ? { Authorization: `Bearer ${t}` } : {}) },
      body: corpo === undefined ? undefined : JSON.stringify(corpo),
    });
  };

  let res: Response;
  try {
    res = await enviar();
  } catch {
    throw new ApiError('Sem conexão com o servidor.', 0, 'NETWORK');
  }

  if (res.status === 401 && autenticado) {
    const r = await renovarUmaVez();
    if (r === 'ok') {
      try {
        res = await enviar();
      } catch {
        throw new ApiError('Sem conexão com o servidor.', 0, 'NETWORK');
      }
    } else if (r === 'negado') {
      await tokens.limpar();
      aoExpirar?.();
      throw new ApiError('Sua sessão expirou. Entre de novo.', 401, 'SESSION_EXPIRED');
    } else {
      throw new ApiError('Sem conexão com o servidor.', 0, 'NETWORK');
    }
  }

  let json: any = null;
  try {
    json = await res.json();
  } catch {
    /* resposta sem corpo */
  }
  if (!res.ok) {
    throw new ApiError((json && (json.error || json.message)) || `Falha (${res.status}).`, res.status, json?.code);
  }
  return json as T;
}
