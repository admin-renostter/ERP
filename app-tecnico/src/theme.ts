import { useColorScheme } from 'react-native';

// Cores do ERP Renostter (azul da marca no claro, azul claro no escuro).
const claro = {
  primaria: '#17557C',
  sobrePrimaria: '#FFFFFF',
  fundo: '#F4F6F8',
  cartao: '#FFFFFF',
  borda: '#D0D7DE',
  texto: '#1F2328',
  suave: '#59636E',
  erro: '#B42318',
  erroFundo: '#FDECEA',
  aviso: '#8A5A00',
  avisoFundo: '#FFF4D6',
  ok: '#1A7F37',
  okFundo: '#E3F6E8',
};
const escuro: typeof claro = {
  primaria: '#30BEFF',
  sobrePrimaria: '#06121A',
  fundo: '#0D1117',
  cartao: '#161B22',
  borda: '#30363D',
  texto: '#E6EDF3',
  suave: '#9AA4AF',
  erro: '#FF8A80',
  erroFundo: '#3B1614',
  aviso: '#F2C46D',
  avisoFundo: '#3A2C0B',
  ok: '#56D364',
  okFundo: '#0F2D1A',
};

export type Tema = typeof claro;
export function useTema(): Tema {
  return useColorScheme() === 'dark' ? escuro : claro;
}

export const espaco = { p: 8, m: 12, g: 16, gg: 24 };
export const raio = 10;
