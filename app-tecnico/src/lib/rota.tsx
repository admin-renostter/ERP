// Rota do técnico no React: iniciar, encerrar e mandar os pontos ao ERP.
// A captura da posição e a fila de pontos ficam em rota-tarefa.ts (funcionam sem tela aberta).
//
// Fluxo: "Iniciar deslocamento" (precisa de sinal e da ciência) -> pontos guardados no aparelho e
// enviados em lote quando há sinal -> "Cheguei ao cliente" encerra; a rota só é fechada no
// servidor depois que o último ponto subiu. Nada é registrado fora desse intervalo.
import * as Location from 'expo-location';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AppState } from 'react-native';

import { api, ApiError } from '@/lib/api';
import { useCampo } from '@/lib/campo';
import { apagar, gravarJson, lerJson } from '@/lib/kv';
import {
  anexarPontos,
  K_CIENCIA,
  K_ESTADO,
  lerPontos,
  limparRotaLocal,
  removerPontos,
  TAREFA_ROTA,
  type EstadoRota,
} from '@/lib/rota-tarefa';

const K_ULTIMA = 'rota_ultima';
const LOTE = 150; // o servidor aceita até 200 por envio
const TIQUE_MS = 10_000;

export type Resumo = { chamadoId: string | null; km: number; pontos: number; fim: string };
type Resultado = { ok: true } | { ok: false; motivo: string; precisaCiencia?: boolean };

type Ctx = {
  carregado: boolean;
  ativa: EstadoRota | null; // rota em andamento, ou encerrada e ainda subindo os últimos pontos
  pendentes: number; // pontos guardados no aparelho, ainda não enviados
  km: number | null; // quilômetros já calculados pelo servidor
  ciente: boolean;
  semPermissao: boolean;
  ultimaRota: Resumo | null;
  aceitarCiencia: (versao?: string) => Promise<void>;
  revogarCiencia: () => Promise<Resultado>;
  iniciar: (chamadoId: string | null) => Promise<Resultado>;
  chegar: () => Promise<Resultado>;
};

const RotaContext = createContext<Ctx | null>(null);

// ---- captura (módulo): a assinatura do modo "app aberto" mora aqui, fora do React
let assinatura: Location.LocationSubscription | null = null;

async function pararCaptura() {
  assinatura?.remove();
  assinatura = null;
  try {
    if (await Location.hasStartedLocationUpdatesAsync(TAREFA_ROTA)) await Location.stopLocationUpdatesAsync(TAREFA_ROTA);
  } catch {
    /* sem tarefa para parar */
  }
}

// Liga a captura. Tenta segundo plano (build instalado); no Expo Go cai para "só com o app aberto".
async function iniciarCaptura(): Promise<EstadoRota['modo'] | null> {
  const fg = await Location.requestForegroundPermissionsAsync();
  if (fg.status !== 'granted') return null;
  try {
    const bg = await Location.requestBackgroundPermissionsAsync();
    if (bg.status === 'granted') {
      if (!(await Location.hasStartedLocationUpdatesAsync(TAREFA_ROTA))) {
        await Location.startLocationUpdatesAsync(TAREFA_ROTA, {
          accuracy: Location.Accuracy.Balanced,
          distanceInterval: 30,
          timeInterval: 20_000,
          pausesUpdatesAutomatically: false,
          showsBackgroundLocationIndicator: true,
          foregroundService: {
            notificationTitle: 'Renostter: rota ativa',
            notificationBody: 'Registrando o deslocamento até o cliente. Toque em "Cheguei ao cliente" para encerrar.',
            notificationColor: '#17557C',
          },
        });
      }
      return 'segundo-plano';
    }
  } catch {
    /* Expo Go ou aparelho sem suporte a segundo plano: segue com o app aberto */
  }
  assinatura?.remove();
  assinatura = await Location.watchPositionAsync(
    { accuracy: Location.Accuracy.Balanced, distanceInterval: 30, timeInterval: 20_000 },
    (l) => {
      void anexarPontos([l]);
    },
  );
  return 'primeiro-plano';
}

const comLimite = <T,>(p: Promise<T>, ms: number) =>
  Promise.race([p, new Promise<never>((_, rej) => setTimeout(() => rej(new Error('tempo')), ms))]);

export function RotaProvider({ children }: { children: ReactNode }) {
  const { online } = useCampo();
  const [carregado, setCarregado] = useState(false);
  const [ativa, setAtiva] = useState<EstadoRota | null>(null);
  const [pendentes, setPendentes] = useState(0);
  const [km, setKm] = useState<number | null>(null);
  const [ciente, setCiente] = useState(false);
  const [semPermissao, setSemPermissao] = useState(false);
  const [ultimaRota, setUltimaRota] = useState<Resumo | null>(null);
  const ativaRef = useRef<EstadoRota | null>(null);
  const onlineRef = useRef(online);
  const enviandoRef = useRef(false);

  // ao sair da conta esta árvore é recriada: para a captura de localização que ainda estiver ligada
  useEffect(
    () => () => {
      void pararCaptura();
    },
    [],
  );

  const definirAtiva = useCallback(async (e: EstadoRota | null) => {
    ativaRef.current = e;
    setAtiva(e);
    if (e) await gravarJson(K_ESTADO, e);
    else await apagar(K_ESTADO);
  }, []);

  const descartarRota = useCallback(async () => {
    await pararCaptura();
    await limparRotaLocal();
    ativaRef.current = null;
    setAtiva(null);
    setPendentes(0);
    setKm(null);
  }, []);

  const concluirNoServidor = useCallback(async (est: EstadoRota) => {
    const r = await api<{ distanciaKm: number; pontos: number; fim?: string }>(`/api/campo/rota/${est.rotaId}/finalizar`, {
      metodo: 'POST',
      corpo: { em: est.fimEm },
    });
    const resumo: Resumo = { chamadoId: est.chamadoId, km: r.distanciaKm, pontos: r.pontos, fim: r.fim ?? est.fimEm ?? new Date().toISOString() };
    await gravarJson(K_ULTIMA, resumo);
    await limparRotaLocal();
    ativaRef.current = null;
    setAtiva(null);
    setPendentes(0);
    setKm(null);
    setUltimaRota(resumo);
  }, []);

  // Sobe os pontos guardados (em lotes) e, se a rota já foi encerrada e não sobrou nada, fecha no servidor.
  const enviarPendentes = useCallback(async () => {
    const est = ativaRef.current;
    if (!est || enviandoRef.current || !onlineRef.current) return;
    enviandoRef.current = true;
    try {
      for (let volta = 0; volta < 20; volta++) {
        const todos = await lerPontos();
        if (!todos.length) break;
        const lote = todos.slice(0, LOTE);
        const r = await api<{ distanciaKm: number }>(`/api/campo/rota/${est.rotaId}/pontos`, { metodo: 'POST', corpo: { pontos: lote } });
        await removerPontos(lote.map((p) => p.uid));
        setKm(r.distanciaKm);
        if (todos.length <= LOTE) break;
      }
      const sobra = await lerPontos();
      setPendentes(sobra.length);
      if (est.fimEm && !sobra.length) await concluirNoServidor(est);
    } catch (e) {
      // rota que não existe mais ou foi cancelada no servidor: não adianta insistir
      if (e instanceof ApiError && (e.status === 404 || e.status === 409)) await descartarRota();
      // sem sinal ou erro do servidor: os pontos ficam guardados e sobem na próxima tentativa
    } finally {
      enviandoRef.current = false;
    }
  }, [concluirNoServidor, descartarRota]);

  // ---- carga inicial: retoma uma rota que estava ativa quando o app foi fechado
  useEffect(() => {
    let vivo = true;
    (async () => {
      const [est, cie, ult, pts] = await Promise.all([
        lerJson<EstadoRota | null>(K_ESTADO, null),
        lerJson<{ versao: string | number } | null>(K_CIENCIA, null),
        lerJson<Resumo | null>(K_ULTIMA, null),
        lerPontos(),
      ]);
      if (!vivo) return;
      ativaRef.current = est;
      setAtiva(est);
      setCiente(!!cie);
      setUltimaRota(ult);
      setPendentes(pts.length);
      setCarregado(true);
      if (est && !est.fimEm) {
        const modo = await iniciarCaptura().catch(() => null);
        if (!vivo) return;
        setSemPermissao(!modo);
        if (modo && modo !== est.modo) await definirAtiva({ ...est, modo });
      }
    })();
    return () => {
      vivo = false;
    };
  }, [definirAtiva]);

  // ---- sinal voltou / app voltou à frente: tenta subir o que ficou guardado
  useEffect(() => {
    onlineRef.current = online;
    if (online && ativaRef.current) void enviarPendentes();
  }, [online, enviarPendentes]);

  useEffect(() => {
    const sub = AppState.addEventListener('change', async (st) => {
      if (st !== 'active' || !ativaRef.current) return;
      const est = ativaRef.current;
      // o modo "app aberto" para quando o app vai ao fundo: religa ao voltar
      if (!est.fimEm && est.modo === 'primeiro-plano' && !assinatura) {
        const modo = await iniciarCaptura().catch(() => null);
        setSemPermissao(!modo);
      }
      void enviarPendentes();
    });
    return () => sub.remove();
  }, [enviarPendentes]);

  const temAtiva = ativa !== null;
  useEffect(() => {
    if (!temAtiva) return;
    let tique = 0;
    const id = setInterval(() => {
      tique++;
      void lerPontos().then((p) => setPendentes(p.length));
      if (tique % 3 === 0) void enviarPendentes(); // a cada ~30 s
    }, TIQUE_MS);
    return () => clearInterval(id);
  }, [temAtiva, enviarPendentes]);

  // ---- ações
  // O aceite definitivo mora no ERP (versão do texto + data). Aqui fica só a lembrança de que este aparelho já mostrou o aviso.
  const aceitarCiencia = useCallback(async (versao?: string) => {
    await gravarJson(K_CIENCIA, { versao: versao ?? '1', em: new Date().toISOString() });
    setCiente(true);
  }, []);

  // Retirar o consentimento: o ERP encerra a rota ativa e o aparelho descarta o que ainda não subiu.
  const revogarCiencia = useCallback(async (): Promise<Resultado> => {
    if (!onlineRef.current) return { ok: false, motivo: 'Sem internet: para retirar o consentimento, conecte-se e tente de novo.' };
    try {
      await api('/api/campo/consentimento', { metodo: 'DELETE' });
    } catch (e) {
      const motivo = e instanceof ApiError ? e.message : 'Não foi possível retirar o consentimento agora. Tente de novo.';
      return { ok: false, motivo };
    }
    await descartarRota();
    await apagar(K_CIENCIA);
    setCiente(false);
    return { ok: true };
  }, [descartarRota]);

  const iniciar = useCallback(
    async (chamadoId: string | null): Promise<Resultado> => {
      const atual = ativaRef.current;
      if (atual) {
        return {
          ok: false,
          motivo: atual.fimEm
            ? 'A rota anterior ainda está sendo enviada. Aguarde o sinal e tente de novo.'
            : 'Já existe uma rota ativa. Encerre-a antes de iniciar outra.',
        };
      }
      const cie = await lerJson<{ versao: string | number } | null>(K_CIENCIA, null);
      if (!cie) return { ok: false, precisaCiencia: true, motivo: 'Leia e aceite o aviso de rastreamento antes de iniciar.' };
      if (!onlineRef.current) return { ok: false, motivo: 'Sem internet: o deslocamento só pode ser iniciado com sinal. Tente de novo ao ter sinal.' };
      const permissao = await Location.requestForegroundPermissionsAsync();
      if (permissao.status !== 'granted') return { ok: false, motivo: 'Permita o uso da localização para registrar o deslocamento.' };
      try {
        const r = await api<{ rotaId: string; jaAtiva: boolean; inicio: string }>('/api/campo/rota/iniciar', {
          metodo: 'POST',
          corpo: { chamadoId: chamadoId ?? undefined, consentimento: true, versao: String(cie.versao) },
        });
        const est: EstadoRota = { rotaId: r.rotaId, chamadoId, inicio: r.inicio, modo: 'primeiro-plano' };
        await definirAtiva(est); // a rota precisa existir no aparelho antes de a captura começar
        setKm(null);
        const modo = await iniciarCaptura().catch(() => null);
        setSemPermissao(!modo);
        if (modo && modo !== est.modo) await definirAtiva({ ...est, modo });
        try {
          const l = await comLimite(Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }), 8000);
          await anexarPontos([l]);
        } catch {
          /* o primeiro ponto chega pela captura normal */
        }
        void enviarPendentes();
        return { ok: true };
      } catch (e) {
        await pararCaptura();
        if (e instanceof ApiError && e.code === 'CONSENTIMENTO_NECESSARIO') {
          setCiente(false);
          await apagar(K_CIENCIA);
          return { ok: false, precisaCiencia: true, motivo: e.message };
        }
        return { ok: false, motivo: e instanceof ApiError ? e.message : 'Não foi possível iniciar o deslocamento.' };
      }
    },
    [definirAtiva, enviarPendentes],
  );

  const chegar = useCallback(async (): Promise<Resultado> => {
    const est = ativaRef.current;
    if (!est || est.fimEm) return { ok: true };
    try {
      const l = await comLimite(Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }), 5000);
      await anexarPontos([l]); // último ponto: a chegada
    } catch {
      /* segue sem o ponto final */
    }
    await pararCaptura();
    await definirAtiva({ ...est, fimEm: new Date().toISOString() });
    void enviarPendentes();
    return { ok: true };
  }, [definirAtiva, enviarPendentes]);

  const valor = useMemo(
    () => ({ carregado, ativa, pendentes, km, ciente, semPermissao, ultimaRota, aceitarCiencia, revogarCiencia, iniciar, chegar }),
    [carregado, ativa, pendentes, km, ciente, semPermissao, ultimaRota, aceitarCiencia, revogarCiencia, iniciar, chegar],
  );
  return <RotaContext.Provider value={valor}>{children}</RotaContext.Provider>;
}

export function useRota(): Ctx {
  const c = useContext(RotaContext);
  if (!c) throw new Error('useRota fora do RotaProvider');
  return c;
}
