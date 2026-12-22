// Guarda dados simples no aparelho (banco SQLite do Expo). Falhar aqui nunca derruba o app.
import Storage from 'expo-sqlite/kv-store';

export async function lerJson<T>(chave: string, padrao: T): Promise<T> {
  try {
    const s = await Storage.getItem(chave);
    return s ? (JSON.parse(s) as T) : padrao;
  } catch {
    return padrao;
  }
}

export async function gravarJson(chave: string, valor: unknown): Promise<boolean> {
  try {
    await Storage.setItem(chave, JSON.stringify(valor));
    return true;
  } catch {
    return false;
  }
}

export async function apagar(chave: string): Promise<void> {
  try {
    await Storage.removeItem(chave);
  } catch {
    /* sem problema */
  }
}
