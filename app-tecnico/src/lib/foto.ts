// Foto do chamado: tira ou escolhe, reduz até caber no limite do servidor (~280 mil caracteres) e devolve data URL.
import * as ImageManipulator from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';

const LIMITE = 270 * 1024;
const TENTATIVAS: { largura: number; qualidade: number }[] = [
  { largura: 1280, qualidade: 0.6 },
  { largura: 1024, qualidade: 0.45 },
  { largura: 800, qualidade: 0.35 },
  { largura: 640, qualidade: 0.3 },
];

async function reduzir(uri: string): Promise<string | null> {
  for (const t of TENTATIVAS) {
    const ctx = ImageManipulator.ImageManipulator.manipulate(uri);
    ctx.resize({ width: t.largura });
    const img = await ctx.renderAsync();
    const out = await img.saveAsync({ compress: t.qualidade, format: ImageManipulator.SaveFormat.JPEG, base64: true });
    if (out.base64) {
      const url = `data:image/jpeg;base64,${out.base64}`;
      if (url.length <= LIMITE) return url;
    }
  }
  return null;
}

export type ResultadoFoto = { ok: true; url: string } | { ok: false; motivo: string; cancelou?: boolean };

export async function escolherFoto(origem: 'camera' | 'galeria'): Promise<ResultadoFoto> {
  if (origem === 'camera') {
    const p = await ImagePicker.requestCameraPermissionsAsync();
    if (!p.granted) return { ok: false, motivo: 'Sem permissão da câmera. Libere nas configurações do aparelho.' };
  }
  const r =
    origem === 'camera'
      ? await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 0.8 })
      : await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.8 });
  if (r.canceled || !r.assets?.length) return { ok: false, motivo: '', cancelou: true };
  const url = await reduzir(r.assets[0].uri);
  return url ? { ok: true, url } : { ok: false, motivo: 'Não foi possível reduzir a foto. Tente outra.' };
}
