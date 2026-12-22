import { useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';

import { Botao, Campo, Faixa } from '@/components/ui';
import { useAuth } from '@/lib/auth';
import { useTema } from '@/theme';

export default function Login() {
  const t = useTema();
  const { entrar } = useAuth();
  const [email, setEmail] = useState('');
  const [senha, setSenha] = useState('');
  const [codigo, setCodigo] = useState('');
  const [pedirCodigo, setPedirCodigo] = useState(false);
  const [erro, setErro] = useState('');
  const [enviando, setEnviando] = useState(false);

  async function enviar() {
    if (!email.trim() || !senha) {
      setErro('Informe e-mail e senha.');
      return;
    }
    setErro('');
    setEnviando(true);
    const r = await entrar(email, senha, pedirCodigo ? codigo : undefined);
    setEnviando(false);
    if (r.ok) return; // o porteiro leva para os chamados
    if (r.precisaCodigo) setPedirCodigo(true);
    setErro(r.erro ?? (r.precisaCodigo ? '' : 'Não foi possível entrar.'));
  }

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: t.fundo }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView contentContainerStyle={s.conteudo} keyboardShouldPersistTaps="handled">
        <View style={{ gap: 4, marginBottom: 8 }}>
          <Text style={[s.marca, { color: t.primaria }]}>Renostter</Text>
          <Text style={{ color: t.suave, fontSize: 15 }}>App do técnico</Text>
        </View>
        {erro ? <Faixa texto={erro} tom="erro" /> : null}
        <Campo
          rotulo="E-mail"
          value={email}
          onChangeText={setEmail}
          autoCapitalize="none"
          autoComplete="email"
          keyboardType="email-address"
          textContentType="username"
          editable={!enviando}
        />
        <Campo
          rotulo="Senha"
          value={senha}
          onChangeText={setSenha}
          secureTextEntry
          autoCapitalize="none"
          autoComplete="current-password"
          textContentType="password"
          editable={!enviando}
        />
        {pedirCodigo ? (
          <Campo
            rotulo="Código do aplicativo autenticador"
            value={codigo}
            onChangeText={setCodigo}
            keyboardType="number-pad"
            autoComplete="one-time-code"
            textContentType="oneTimeCode"
            maxLength={12}
            editable={!enviando}
          />
        ) : null}
        <Botao titulo={pedirCodigo ? 'Confirmar código' : 'Entrar'} onPress={enviar} carregando={enviando} />
        <Text style={{ color: t.suave, fontSize: 13, textAlign: 'center' }}>
          Esqueceu a senha? Peça o link de redefinição no ERP, em erp.renostter.com.
        </Text>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const s = StyleSheet.create({
  conteudo: { flexGrow: 1, justifyContent: 'center', gap: 16, padding: 24 },
  marca: { fontSize: 32, fontWeight: '800' },
});
