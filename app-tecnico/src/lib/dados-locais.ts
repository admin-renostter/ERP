// Apaga do aparelho tudo que pertence ao técnico quando ele sai da conta (LGPD: dados de chamados e de
// clientes, fotos e ações na fila e o trajeto não ficam para trás num aparelho que pode trocar de mãos).
import * as Location from 'expo-location';

import { apagar } from '@/lib/kv';
import { K_CIENCIA, K_ESTADO, K_PONTOS, TAREFA_ROTA } from '@/lib/rota-tarefa';

// Chaves da biometria e do último login completo (e-mail, senha e 2FA).
export const K_BIO_ATIVA = 'bio_ativa';
export const K_BIO_DECIDIDO = 'bio_decidido';
export const K_LOGIN_EM = 'login_completo_em';

export async function limparDadosLocais(uid: string | null | undefined): Promise<void> {
  try {
    if (await Location.hasStartedLocationUpdatesAsync(TAREFA_ROTA)) await Location.stopLocationUpdatesAsync(TAREFA_ROTA);
  } catch {
    /* sem tarefa de localização para parar */
  }
  const chaves = [K_ESTADO, K_PONTOS, K_CIENCIA, 'rota_ultima', K_BIO_ATIVA, K_BIO_DECIDIDO, K_LOGIN_EM];
  if (uid) chaves.push(`campo_cache_${uid}`, `campo_fila_${uid}`, `campo_avisos_${uid}`);
  await Promise.all(chaves.map((c) => apagar(c)));
}
