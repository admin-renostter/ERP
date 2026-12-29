// Chamados do técnico guardados no aparelho + fila de ações feitas sem sinal (status, comentário, foto).
// Mesma regra do Modo campo do navegador: comentário e foto sempre entram; status só vale se o chamado
// não mudou no escritório. Cada ação tem um uid, então reenviar nunca duplica.
import NetInfo from '@react-native-community/netinfo';
import * as Crypto from 'expo-crypto';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AppState } from 'react-native';

import { ApiError, api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { gravarJson, lerJson } from '@/lib/kv';

export type Comentario = {
  id: string;
  autor: string;
  papel: string;
  texto: string;
  interno: boolean;
  em: string;
  temFoto: boolean;
  offlineEm: string | null;
};
export type Chamado = {
  id: string;
  numero: string;
  titulo: string;
  descricao: string;
  categoria: string;
  prioridade: string;
  status: string;
  abertoEm: string;
  cliente: string;
  endereco: string;
  comentarios: Comentario[];
};
export type Acao = {
  uid: string;
  tipo: 'comentario' | 'foto' | 'status' | 'peca';
  chamadoId: string;
  em: string;
  texto?: string;
  fotos?: string[];
  produtoId?: string; // peça lançada no chamado (baixa de estoque no servidor)
  produtoNome?: string; // só para mostrar na fila; o servidor ignora
  quantidade?: number;
  statusVisto?: string;
  statusNovo?: string;
  retornoPrevisto?: string; // AAAA-MM-DD; obrigatório ao pôr o chamado em "Aguardando Peça" (o servidor recusa sem ela)
  peca?: string; // nome da peça aguardada (opcional)
};
export type Aviso = { t: number; texto: string; erro: boolean };
type Cache = { geradoEm: string | null; chamados: Chamado[] };
type NovaAcao = Omit<Acao, 'uid' | 'em'>;

type Ctx = {
  chamados: Chamado[];
  geradoEm: string | null;
  fila: Acao[];
  avisos: Aviso[];
  online: boolean;
  sincronizando: boolean;
  atualizando: boolean;
  atualizar: () => Promise<void>;
  enfileirar: (a: NovaAcao) => Promise<boolean>;
  limparAvisos: () => void;
};

const CampoContext = createContext<Ctx | null>(null);
const LOTE = 20;

function novoUid(): string {
  return 'a' + Crypto.randomUUID().replace(/-/g, '');
}

export function CampoProvider({ children }: { children: ReactNode }) {
  const { usuario } = useAuth();
  const uid = usuario?.id ?? null;
  const [cache, setCache] = useState<Cache>({ geradoEm: null, chamados: [] });
  const [fila, setFila] = useState<Acao[]>([]);
  const [avisos, setAvisos] = useState<Aviso[]>([]);
  const [online, setOnline] = useState(true);
  const [sincronizando, setSincronizando] = useState(false);
  const [atualizando, setAtualizando] = useState(false);
  const filaRef = useRef<Acao[]>([]);
  const ocupado = useRef(false);
  const cacheRef = useRef<Cache>({ geradoEm: null, chamados: [] });
  const onlineRef = useRef(true);
  const seqAviso = useRef(0);

  useEffect(() => {
    cacheRef.current = cache;
  }, [cache]);

  const kCache = `campo_cache_${uid}`;
  const kFila = `campo_fila_${uid}`;
  const kAvisos = `campo_avisos_${uid}`;

  const guardarFila = useCallback(
    async (nova: Acao[]) => {
      filaRef.current = nova;
      setFila(nova);
      return gravarJson(kFila, nova);
    },
    [kFila],
  );

  const avisar = useCallback(
    (texto: string, erro = false) => {
      setAvisos((a) => {
        const novo = [{ t: Date.now() + (seqAviso.current++ % 1000) / 1000, texto, erro }, ...a].slice(0, 8);
        void gravarJson(kAvisos, novo);
        return novo;
      });
    },
    [kAvisos],
  );

  // carrega o que está guardado ao entrar
  useEffect(() => {
    if (!uid) {
      setCache({ geradoEm: null, chamados: [] });
      setFila([]);
      filaRef.current = [];
      setAvisos([]);
      return;
    }
    (async () => {
      const [c, f, a] = await Promise.all([
        lerJson<Cache>(kCache, { geradoEm: null, chamados: [] }),
        lerJson<Acao[]>(kFila, []),
        lerJson<Aviso[]>(kAvisos, []),
      ]);
      // se a atualização pela internet já chegou antes da leitura do aparelho, não volta para uma cópia mais velha
      setCache((atual) => (atual.geradoEm && (!c.geradoEm || atual.geradoEm >= c.geradoEm) ? atual : c));
      filaRef.current = f;
      setFila(f);
      setAvisos(a);
    })();
  }, [uid, kCache, kFila, kAvisos]);

  const atualizar = useCallback(async () => {
    if (!uid) return;
    setAtualizando(true);
    try {
      const r = await api<{ data: Cache }>('/api/campo/meus');
      if (r.data && Array.isArray(r.data.chamados)) {
        // compara com a cópia anterior para avisar o que o escritório mudou (só depois da primeira carga)
        const antes = cacheRef.current;
        if (antes.geradoEm) {
          const velhos = new Map(antes.chamados.map((x) => [x.id, x]));
          const comPendencia = new Set(filaRef.current.map((a) => a.chamadoId));
          for (const n of r.data.chamados) {
            const v = velhos.get(n.id);
            if (!v) avisar(`Novo chamado #${n.numero}: ${n.titulo}`);
            else if (v.status !== n.status && !comPendencia.has(n.id)) avisar(`Chamado #${n.numero} agora está "${n.status}".`);
          }
          const novos = new Set(r.data.chamados.map((x) => x.id));
          for (const v of antes.chamados) if (!novos.has(v.id) && !comPendencia.has(v.id)) avisar(`Chamado #${v.numero} saiu da sua lista (fechado ou reatribuído).`);
        }
        setCache(r.data);
        await gravarJson(kCache, r.data);
      }
    } catch (e) {
      if (!(e instanceof ApiError && e.semRede)) avisar('Não foi possível atualizar os chamados agora.', true);
    } finally {
      setAtualizando(false);
    }
  }, [uid, kCache, avisar]);

  const sincronizar = useCallback(async () => {
    if (!uid || ocupado.current || !filaRef.current.length) return;
    ocupado.current = true;
    setSincronizando(true);
    try {
      for (;;) {
        const lote = filaRef.current.slice(0, LOTE);
        if (!lote.length) break;
        let resultados: any[] = [];
        try {
          const r = await api<{ data: { resultados: any[] } }>('/api/campo/sincronizar', { metodo: 'POST', corpo: { acoes: lote } });
          resultados = r.data?.resultados ?? [];
        } catch (e) {
          if (e instanceof ApiError && !e.semRede && e.status >= 400 && e.status < 500 && e.code !== 'SESSION_EXPIRED') {
            avisar(`O servidor recusou o envio: ${e.message}`, true);
            await guardarFila(filaRef.current.slice(lote.length)); // lote recusado de vez: descarta
            continue;
          }
          if (e instanceof ApiError && e.code === 'SESSION_EXPIRED') avisar('Sua sessão expirou. Entre de novo; as pendências continuam guardadas.', true);
          break; // sem rede ou erro do servidor: mantém a fila para depois
        }
        const por: Record<string, any> = {};
        resultados.forEach((x) => (por[x.uid] = x));
        const manter: Acao[] = [];
        for (const a of lote) {
          const x = por[a.uid];
          if (!x) manter.push(a);
          else if (x.ok) {
            if (a.tipo === 'peca') avisar(`Peça lançada: ${x.quantidade}x ${x.produto} (saldo agora ${x.saldoApos}).`);
            if (x.conflito) avisar(`O chamado já estava "${x.statusAtual}" no escritório; seu status não foi aplicado (ficou um comentário interno).`, true);
          } else if (x.permanente) {
            avisar(`Ação recusada (${a.tipo === 'status' ? 'status ' + a.statusNovo : a.tipo === 'peca' ? 'peça ' + (a.produtoNome ?? '') : a.tipo}): ${x.erro}`, true);
          } else manter.push(a);
        }
        const resto = manter.concat(filaRef.current.slice(lote.length));
        await guardarFila(resto);
        if (manter.length === lote.length) break; // nada andou: evita laço
      }
    } finally {
      ocupado.current = false;
      setSincronizando(false);
    }
    await atualizar();
  }, [uid, avisar, guardarFila, atualizar]);

  // envia a fila (se houver) e baixa de novo todos os chamados ativos do técnico
  const renovar = useCallback(async () => {
    if (filaRef.current.length) await sincronizar(); // já atualiza ao terminar
    else await atualizar();
  }, [sincronizar, atualizar]);

  // modo offline automático: guarda tudo quando há sinal e usa a cópia quando não há.
  // Baixa ao entrar, quando o sinal volta, quando o app volta para a tela e a cada 5 minutos com o app aberto.
  useEffect(() => {
    if (!uid) return;
    const cancelar = NetInfo.addEventListener((s) => {
      const on = !!s.isConnected && s.isInternetReachable !== false;
      onlineRef.current = on;
      setOnline(on);
      if (on) void renovar();
    });
    const app = AppState.addEventListener('change', (st) => {
      if (st === 'active' && onlineRef.current) void renovar();
    });
    const timer = setInterval(() => {
      if (onlineRef.current && AppState.currentState === 'active') void renovar();
    }, 5 * 60 * 1000);
    return () => {
      cancelar();
      app.remove();
      clearInterval(timer);
    };
  }, [uid, renovar]);

  const enfileirar = useCallback<Ctx['enfileirar']>(
    async (nova) => {
      const acao: Acao = { ...nova, uid: novoUid(), em: new Date().toISOString() };
      const ok = await guardarFila([...filaRef.current, acao]);
      if (!ok) {
        filaRef.current = filaRef.current.filter((a) => a.uid !== acao.uid);
        setFila(filaRef.current);
        avisar('Sem espaço no aparelho para guardar. Envie as pendências com internet antes de continuar.', true);
        return false;
      }
      // mostra a mudança de status na hora, mesmo sem sinal
      if (acao.tipo === 'status' && acao.statusNovo) {
        setCache((c) => {
          const novoCache = { ...c, chamados: c.chamados.map((x) => (x.id === acao.chamadoId ? { ...x, status: acao.statusNovo! } : x)) };
          void gravarJson(kCache, novoCache);
          return novoCache;
        });
      }
      void sincronizar();
      return true;
    },
    [guardarFila, avisar, kCache, sincronizar],
  );

  const limparAvisos = useCallback(() => {
    setAvisos([]);
    void gravarJson(kAvisos, []);
  }, [kAvisos]);

  const valor = useMemo(
    () => ({ chamados: cache.chamados, geradoEm: cache.geradoEm, fila, avisos, online, sincronizando, atualizando, atualizar, enfileirar, limparAvisos }),
    [cache, fila, avisos, online, sincronizando, atualizando, atualizar, enfileirar, limparAvisos],
  );
  return <CampoContext.Provider value={valor}>{children}</CampoContext.Provider>;
}

export function useCampo(): Ctx {
  const c = useContext(CampoContext);
  if (!c) throw new Error('useCampo fora do CampoProvider');
  return c;
}
