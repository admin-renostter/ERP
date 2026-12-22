// Peças visuais pequenas e iguais em todas as telas.
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View, type TextInputProps } from 'react-native';

import { raio, useTema } from '@/theme';

export function Botao({
  titulo,
  onPress,
  desabilitado,
  carregando,
  variante = 'primario',
}: {
  titulo: string;
  onPress: () => void;
  desabilitado?: boolean;
  carregando?: boolean;
  variante?: 'primario' | 'contorno' | 'perigo';
}) {
  const t = useTema();
  const off = desabilitado || carregando;
  const fundo = variante === 'primario' ? t.primaria : variante === 'perigo' ? t.erro : 'transparent';
  const cor = variante === 'contorno' ? t.primaria : t.sobrePrimaria;
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      disabled={off}
      style={({ pressed }) => [
        s.botao,
        { backgroundColor: fundo, borderColor: variante === 'contorno' ? t.primaria : fundo, opacity: off ? 0.5 : pressed ? 0.85 : 1 },
      ]}>
      {carregando ? <ActivityIndicator color={cor} /> : <Text style={[s.botaoTexto, { color: cor }]}>{titulo}</Text>}
    </Pressable>
  );
}

export function Campo({ rotulo, ...props }: TextInputProps & { rotulo: string }) {
  const t = useTema();
  return (
    <View style={{ gap: 4 }}>
      <Text style={[s.rotulo, { color: t.suave }]}>{rotulo}</Text>
      <TextInput
        placeholderTextColor={t.suave}
        {...props}
        style={[s.input, { color: t.texto, backgroundColor: t.cartao, borderColor: t.borda }, props.multiline && s.multi, props.style]}
      />
    </View>
  );
}

export function Etiqueta({ texto, tom = 'neutro' }: { texto: string; tom?: 'neutro' | 'ok' | 'aviso' | 'erro' }) {
  const t = useTema();
  const mapa = {
    neutro: { f: t.borda, c: t.texto },
    ok: { f: t.okFundo, c: t.ok },
    aviso: { f: t.avisoFundo, c: t.aviso },
    erro: { f: t.erroFundo, c: t.erro },
  }[tom];
  return (
    <View style={[s.etiqueta, { backgroundColor: mapa.f }]}>
      <Text style={[s.etiquetaTexto, { color: mapa.c }]}>{texto}</Text>
    </View>
  );
}

export function tomDoStatus(status: string): 'neutro' | 'ok' | 'aviso' | 'erro' {
  if (status === 'Resolvido' || status === 'Fechado') return 'ok';
  if (status === 'Aguardando Peça') return 'aviso';
  if (status === 'Cancelado') return 'erro';
  return 'neutro';
}

export function Faixa({ texto, tom }: { texto: string; tom: 'aviso' | 'erro' | 'ok' }) {
  const t = useTema();
  const m = { aviso: [t.avisoFundo, t.aviso], erro: [t.erroFundo, t.erro], ok: [t.okFundo, t.ok] }[tom];
  return (
    <View style={[s.faixa, { backgroundColor: m[0] }]}>
      <Text style={{ color: m[1], fontSize: 14 }}>{texto}</Text>
    </View>
  );
}

export function formatarData(iso?: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '';
  return d.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
}

const s = StyleSheet.create({
  botao: { minHeight: 48, borderRadius: raio, borderWidth: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16 },
  botaoTexto: { fontSize: 16, fontWeight: '600' },
  rotulo: { fontSize: 13, fontWeight: '600' },
  input: { minHeight: 48, borderRadius: raio, borderWidth: 1, paddingHorizontal: 12, fontSize: 16 },
  multi: { minHeight: 96, paddingTop: 12, textAlignVertical: 'top' },
  etiqueta: { alignSelf: 'flex-start', borderRadius: 999, paddingHorizontal: 10, paddingVertical: 3 },
  etiquetaTexto: { fontSize: 12, fontWeight: '600' },
  faixa: { borderRadius: raio, padding: 12 },
});
