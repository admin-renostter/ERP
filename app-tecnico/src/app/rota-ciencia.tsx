import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { ScrollView, StyleSheet, Switch, Text, View } from 'react-native';

import { Botao, Faixa } from '@/components/ui';
import { api } from '@/lib/api';
import { useRota } from '@/lib/rota';
import { espaco, raio, useTema } from '@/theme';

// Aviso mostrado antes do deslocamento. O texto e a versão vêm do ERP (GET /api/campo/consentimento), então
// o escritório pode atualizar o aviso sem publicar um app novo. O aceite é gravado no servidor com a versão
// lida aqui; se o texto mudar, o ERP pede o aceite de novo. O texto abaixo só aparece se o ERP não responder.
// Base legal e prazo dependem de confirmação do advogado (ver dossiê de LGPD).
type Item = { titulo: string; texto: string };
type Aviso = { versao: string; itens: Item[] };

const AVISO_PADRAO: Aviso = {
  versao: '1',
  itens: [
    {
      titulo: 'O que é registrado',
      texto:
        'A posição do seu aparelho (latitude, longitude, precisão e velocidade) a cada cerca de 30 metros ou 20 segundos, depois que você tocar em "Iniciar deslocamento".',
    },
    {
      titulo: 'Quando para',
      texto:
        'Quando você tocar em "Cheguei ao cliente". Antes de iniciar e depois de encerrar, sua posição não é registrada. O Android mostra uma notificação fixa enquanto a rota estiver ativa.',
    },
    {
      titulo: 'Para que serve',
      texto: 'Comprovar o deslocamento até o cliente, calcular os quilômetros e avisar ao cliente que o técnico está a caminho.',
    },
    {
      titulo: 'Quem vê',
      texto: 'Você e a gestão da Renostter. O cliente vê apenas o aviso de "técnico a caminho", sem o seu trajeto.',
    },
    {
      titulo: 'Por quanto tempo',
      texto: 'Os pontos detalhados são apagados depois de 90 dias. Fica só o resumo da rota: data, distância e duração.',
    },
    {
      titulo: 'Seus direitos',
      texto:
        'Você pode ver os seus dados, pedir correção ou apagamento ao encarregado de dados da Renostter (veja a Política de Privacidade) e retirar este consentimento quando quiser, pelo próprio app.',
    },
  ],
};

export default function RotaCiencia() {
  const t = useTema();
  const router = useRouter();
  const { chamadoId } = useLocalSearchParams<{ chamadoId?: string }>();
  const { aceitarCiencia, iniciar } = useRota();
  const [aviso, setAviso] = useState<Aviso>(AVISO_PADRAO);
  const [li, setLi] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState('');

  useEffect(() => {
    let vivo = true;
    api<{ versao: string; itens: Item[] }>('/api/campo/consentimento')
      .then((c) => {
        if (vivo && c.versao && Array.isArray(c.itens) && c.itens.length) setAviso({ versao: String(c.versao), itens: c.itens });
      })
      .catch(() => {
        /* sem resposta do ERP: fica o texto padrão */
      });
    return () => {
      vivo = false;
    };
  }, []);

  async function concordar() {
    setErro('');
    setOcupado(true);
    await aceitarCiencia(aviso.versao);
    const r = await iniciar(chamadoId ?? null);
    setOcupado(false);
    if (r.ok) router.back();
    else setErro(r.motivo);
  }

  return (
    <ScrollView style={{ backgroundColor: t.fundo }} contentContainerStyle={{ padding: espaco.g, gap: espaco.g }}>
      <Stack.Screen options={{ title: 'Registro do deslocamento' }} />
      <Text style={{ color: t.texto, fontSize: 20, fontWeight: '700' }}>Registro do trajeto até o cliente</Text>
      <Text style={{ color: t.suave }}>
        Para comprovar o deslocamento, o app registra o seu trajeto enquanto você estiver indo ao cliente. Leia como funciona:
      </Text>
      {aviso.itens.map((i) => (
        <View key={i.titulo} style={[s.cartao, { backgroundColor: t.cartao, borderColor: t.borda }]}>
          <Text style={{ color: t.texto, fontWeight: '700' }}>{i.titulo}</Text>
          <Text style={{ color: t.texto }}>{i.texto}</Text>
        </View>
      ))}
      <View style={s.linha}>
        <Switch value={li} onValueChange={setLi} trackColor={{ true: t.primaria }} />
        <Text style={{ color: t.texto, flex: 1 }}>Li e estou ciente de como o meu trajeto é registrado.</Text>
      </View>
      {erro ? <Faixa tom="erro" texto={erro} /> : null}
      <Botao titulo="Concordar e iniciar deslocamento" desabilitado={!li} carregando={ocupado} onPress={concordar} />
      <Botao titulo="Agora não" variante="contorno" onPress={() => router.back()} />
    </ScrollView>
  );
}

const s = StyleSheet.create({
  cartao: { borderWidth: 1, borderRadius: raio, padding: 14, gap: 4 },
  linha: { flexDirection: 'row', alignItems: 'center', gap: 12 },
});
