// Tarefa de localização e fila de pontos da rota.
// Fica separada das telas porque o Android pode acordar o app só para entregar um ponto
// (segundo plano), sem nenhuma tela aberta. Por isso nada aqui depende do React.
//
// Regra de privacidade (LGPD): só se guarda ponto enquanto existe uma rota ativa, aberta pelo
// técnico em "Iniciar deslocamento". Sem rota ativa, a própria tarefa se desliga.
import * as Crypto from 'expo-crypto';
import * as Location from 'expo-location';
import * as TaskManager from 'expo-task-manager';

import { apagar, gravarJson, lerJson } from '@/lib/kv';

export const TAREFA_ROTA = 'renostter-rota-tecnico';
export const K_ESTADO = 'rota_estado';
export const K_PONTOS = 'rota_pontos';
export const K_CIENCIA = 'rota_ciencia';

const PRECISAO_MAX_M = 100; // o servidor também descarta pontos piores que isso
const MAX_GUARDADOS = 5000; // teto de segurança: descarta os mais antigos se ficar dias sem sinal

export type Ponto = {
  uid: string;
  latitude: number;
  longitude: number;
  precisao?: number;
  velocidade?: number;
  em: string;
};

export type EstadoRota = {
  rotaId: string;
  chamadoId: string | null;
  inicio: string;
  // segundo-plano: registra com o app fechado (build instalado); primeiro-plano: só com o app aberto (Expo Go)
  modo: 'segundo-plano' | 'primeiro-plano';
  fimEm?: string; // preenchido quando o técnico toca em "Cheguei ao cliente"; a rota segue até subir tudo
};

// Fila com trava: o app e a tarefa de segundo plano nunca mexem na lista ao mesmo tempo.
let trava: Promise<unknown> = Promise.resolve();
function exclusivo<T>(fn: () => Promise<T>): Promise<T> {
  const r = trava.then(fn);
  trava = r.then(
    () => undefined,
    () => undefined,
  );
  return r;
}

export function lerPontos(): Promise<Ponto[]> {
  return lerJson<Ponto[]>(K_PONTOS, []);
}

export function removerPontos(uids: string[]): Promise<void> {
  return exclusivo(async () => {
    const sai = new Set(uids);
    const atuais = await lerJson<Ponto[]>(K_PONTOS, []);
    await gravarJson(
      K_PONTOS,
      atuais.filter((p) => !sai.has(p.uid)),
    );
  });
}

// Guarda as posições recebidas. Devolve quantas entraram (0 = sem rota ativa ou todas imprecisas).
export function anexarPontos(locs: Location.LocationObject[]): Promise<number> {
  return exclusivo(async () => {
    const estado = await lerJson<EstadoRota | null>(K_ESTADO, null);
    if (!estado || estado.fimEm) return 0;
    const novos: Ponto[] = [];
    for (const l of locs) {
      const c = l.coords;
      if (c.accuracy != null && c.accuracy > PRECISAO_MAX_M) continue;
      novos.push({
        uid: Crypto.randomUUID(),
        latitude: c.latitude,
        longitude: c.longitude,
        precisao: c.accuracy ?? undefined,
        velocidade: c.speed != null && c.speed >= 0 ? c.speed : undefined,
        em: new Date(l.timestamp).toISOString(),
      });
    }
    if (!novos.length) return 0;
    const atuais = await lerJson<Ponto[]>(K_PONTOS, []);
    await gravarJson(K_PONTOS, atuais.concat(novos).slice(-MAX_GUARDADOS));
    return novos.length;
  });
}

export async function limparRotaLocal(): Promise<void> {
  await apagar(K_ESTADO);
  await exclusivo(() => apagar(K_PONTOS));
}

// A tarefa precisa ser definida no carregamento do módulo (fora de qualquer componente).
TaskManager.defineTask(TAREFA_ROTA, async ({ data, error }) => {
  if (error) return;
  const locs = (data as { locations?: Location.LocationObject[] } | undefined)?.locations;
  if (!locs || !locs.length) return;
  const entraram = await anexarPontos(locs);
  if (entraram === 0) {
    // sem rota ativa (encerrada ou apagada): desliga o rastreamento de vez
    const estado = await lerJson<EstadoRota | null>(K_ESTADO, null);
    if (!estado || estado.fimEm) {
      try {
        await Location.stopLocationUpdatesAsync(TAREFA_ROTA);
      } catch {
        /* já estava parada */
      }
    }
  }
});
