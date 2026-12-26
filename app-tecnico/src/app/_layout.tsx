import { Stack, useRouter, useSegments } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { ActivityIndicator, View } from 'react-native';

import { AuthProvider, useAuth } from '@/lib/auth';
import { BiometriaProvider, TelaBloqueio, useBiometria } from '@/lib/biometria';
import { CampoProvider, useCampo } from '@/lib/campo';
import { RotaProvider, useRota } from '@/lib/rota';
import '@/lib/rota-tarefa'; // define a tarefa de localizacao ja no carregamento do app
import { sairComConfirmacao } from '@/lib/saida';
import { useTema } from '@/theme';

function Carregando() {
  const t = useTema();
  return (
    <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: t.fundo }}>
      <ActivityIndicator color={t.primaria} />
    </View>
  );
}

// Sem sessão, só a tela de login; com sessão, vai direto para os chamados. Com a biometria ativa,
// uma tela de bloqueio fica por cima de tudo até o técnico confirmar a digital ou o rosto.
function Porteiro() {
  const { usuario, carregando, sair } = useAuth();
  const { bloqueado, pronta } = useBiometria();
  const { fila } = useCampo();
  const { pendentes } = useRota();
  const segmentos = useSegments();
  const router = useRouter();
  const t = useTema();

  useEffect(() => {
    if (carregando) return;
    const naLogin = segmentos[0] === 'login';
    if (!usuario && !naLogin) router.replace('/login');
    else if (usuario && naLogin) router.replace('/');
  }, [usuario, carregando, segmentos, router]);

  if (carregando || !pronta) return <Carregando />;
  return (
    <View style={{ flex: 1 }}>
      <Stack
        screenOptions={{
          headerStyle: { backgroundColor: t.primaria },
          headerTintColor: t.sobrePrimaria,
          contentStyle: { backgroundColor: t.fundo },
        }}>
        <Stack.Screen name="index" options={{ title: 'Meus chamados' }} />
        <Stack.Screen name="login" options={{ title: 'Renostter', headerShown: false }} />
        <Stack.Screen name="leitor" options={{ title: 'Ler código' }} />
        <Stack.Screen name="entrada" options={{ title: 'Entrada de estoque' }} />
        <Stack.Screen name="chamado/[id]" options={{ title: 'Chamado' }} />
        <Stack.Screen name="rota-ciencia" options={{ title: 'Registro do deslocamento' }} />
        <Stack.Screen name="rota-dia" options={{ title: 'Rota do dia' }} />
      </Stack>
      {usuario && bloqueado ? <TelaBloqueio onSair={() => sairComConfirmacao(fila.length + pendentes, sair)} /> : null}
    </View>
  );
}

// A árvore abaixo da sessão é recriada a cada troca de usuário (entrar ou sair): assim nada do técnico
// anterior (chamados, fila, rota em memória) sobrevive na tela.
function Arvore() {
  const { usuario, carregando } = useAuth();
  if (carregando) return <Carregando />;
  return (
    <CampoProvider key={usuario?.id ?? 'sem-sessao'}>
      <RotaProvider>
        <BiometriaProvider>
          <StatusBar style="light" />
          <Porteiro />
        </BiometriaProvider>
      </RotaProvider>
    </CampoProvider>
  );
}

export default function RootLayout() {
  return (
    <AuthProvider>
      <Arvore />
    </AuthProvider>
  );
}
