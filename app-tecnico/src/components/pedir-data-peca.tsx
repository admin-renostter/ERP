// Pop-up que pede a data prevista de retorno da peça quando o técnico põe o chamado em "Aguardando Peça".
// Sem data válida não confirma. Funciona sem internet: a data vai junto com a ação na fila.
import { useState } from 'react';
import { KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { Botao, Campo, Faixa } from '@/components/ui';
import { atalhos, formatarDia, mascaraData, textoPeca, validarDataDigitada } from '@/lib/data-retorno';
import { espaco, raio, useTema } from '@/theme';

export type PedidoPeca = { retornoPrevisto: string; peca: string };

type Props = {
  onConfirmar: (p: PedidoPeca) => void;
  onCancelar: () => void;
};

// O formulário só existe enquanto o pop-up está aberto: cada abertura começa com os campos limpos.
function Formulario({ onConfirmar, onCancelar }: Props) {
  const t = useTema();
  const [data, setData] = useState('');
  const [peca, setPeca] = useState('');
  const [erro, setErro] = useState('');

  function confirmar() {
    const v = validarDataDigitada(data);
    if (!v.ok) {
      setErro(v.erro);
      return;
    }
    setErro('');
    onConfirmar({ retornoPrevisto: v.dia, peca: textoPeca(peca) });
  }

  return (
    <KeyboardAvoidingView style={s.fundo} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <View style={[s.caixa, { backgroundColor: t.cartao, borderColor: t.borda }]}>
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: espaco.m }}>
          <Text style={{ color: t.texto, fontSize: 18, fontWeight: '700' }}>Falta de peça</Text>
          <Text style={{ color: t.suave }}>Quando a peça deve chegar para você voltar e fazer a troca?</Text>

          {erro ? <Faixa tom="erro" texto={erro} /> : null}

          <Campo
            rotulo="Data prevista de retorno"
            value={data}
            onChangeText={(x) => {
              setData(mascaraData(x));
              setErro('');
            }}
            placeholder="dd/mm/aaaa"
            keyboardType="number-pad"
            maxLength={10}
            accessibilityLabel="Data prevista de retorno, dia, mês e ano"
          />

          <View style={s.linhaQuebra}>
            {atalhos().map((a) => (
              <Pressable
                key={a.rotulo}
                accessibilityRole="button"
                accessibilityLabel={`${a.rotulo}, ${formatarDia(a.dia)}`}
                onPress={() => {
                  setData(formatarDia(a.dia));
                  setErro('');
                }}
                style={[s.atalho, { borderColor: t.primaria }]}>
                <Text style={{ color: t.primaria, fontWeight: '600' }}>{a.rotulo}</Text>
              </Pressable>
            ))}
          </View>

          <Campo rotulo="Peça (opcional)" value={peca} onChangeText={setPeca} placeholder="Ex.: placa eletrônica" maxLength={200} />

          <View style={s.linhaQuebra}>
            <View style={{ flexGrow: 1 }}>
              <Botao titulo="Cancelar" variante="contorno" onPress={onCancelar} />
            </View>
            <View style={{ flexGrow: 1 }}>
              <Botao titulo="Confirmar" onPress={confirmar} />
            </View>
          </View>
        </ScrollView>
      </View>
    </KeyboardAvoidingView>
  );
}

export function PedirDataPeca({ visivel, onConfirmar, onCancelar }: Props & { visivel: boolean }) {
  return (
    <Modal visible={visivel} transparent animationType="fade" onRequestClose={onCancelar}>
      {visivel ? <Formulario onConfirmar={onConfirmar} onCancelar={onCancelar} /> : null}
    </Modal>
  );
}

const s = StyleSheet.create({
  fundo: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'center', padding: espaco.g },
  caixa: { borderRadius: raio, borderWidth: 1, padding: espaco.g, maxHeight: '90%' },
  linhaQuebra: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  atalho: { minHeight: 40, borderWidth: 1, borderRadius: raio, paddingHorizontal: 14, alignItems: 'center', justifyContent: 'center' },
});
