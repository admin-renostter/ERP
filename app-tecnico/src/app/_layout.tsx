import { Stack, useRouter, useSegments } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { ActivityIndicator, View } from 'react-native';

import { AuthProvider, useAuth } from '@/lib/auth';
import { CampoProvider } from '@/lib/campo';
import { useTema } from '@/theme';

// Sem sessão, só a tela de login; com sessão, vai direto para os chamados.
function Porteiro() {
  const { usuario, carregando } = useAuth();
  const segmentos = useSegments();
  const router = useRouter();
  const t = useTema();

  useEffect(() => {
    if (carregando) return;
    const naLogin = segmentos[0] === 'login';
    if (!usuario && !naLogin) router.replace('/login');
    else if (usuario && naLogin) router.replace('/');
  }, [usuario, carregando, segmentos, router]);

  if (carregando) {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: t.fundo }}>
        <ActivityIndicator color={t.primaria} />
      </View>
    );
  }
  return (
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
    </Stack>
  );
}

export default function RootLayout() {
  return (
    <AuthProvider>
      <CampoProvider>
        <StatusBar style="light" />
        <Porteiro />
      </CampoProvider>
    </AuthProvider>
  );
}
