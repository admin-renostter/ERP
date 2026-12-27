// Cartão "Deslocamento" da tela do chamado: iniciar a rota, acompanhar e encerrar ("Cheguei ao cliente").
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Alert, Text, View } from 'react-native';

import { Botao, Etiqueta, Faixa } from '@/components/ui';
import { useCampo } from '@/lib/campo';
import { useRota } from '@/lib/rota';
import { espaco, raio, useTema } from '@/theme';

function hora(iso?: string) {
  if (!iso) return '';
  const d = new Date(iso);
  return isNaN(d.getTime()) ? '' : d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
}

export function Deslocamento({ chamadoId }: { chamadoId: string }) {
  const t = useTema();
  const router = useRouter();
  const { online } = useCampo();
  const { carregado, ativa, pendentes, km, ciente, semPermissao, ultimaRota, iniciar, chegar } = useRota();
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState('');

  if (!carregado) return null;
  const caixa = { borderWidth: 1, borderColor: t.borda, backgroundColor: t.cartao, borderRadius: raio, padding: 14, gap: espaco.p } as const;
  const titulo = <Text style={{ color: t.texto, fontSize: 16, fontWeight: '700' }}>Deslocamento</Text>;

  // rota ativa em outro chamado
  if (ativa && ativa.chamadoId !== chamadoId) {
    return (
      <View style={caixa}>
        {titulo}
        <Faixa tom="aviso" texto="Há uma rota ativa em outro chamado. Encerre-a lá (Cheguei ao cliente) antes de iniciar esta." />
      </View>
    );
  }

  // rota deste chamado, encerrada, subindo os últimos pontos
  if (ativa && ativa.fimEm) {
    return (
      <View style={caixa}>
        {titulo}
        <Etiqueta texto="Encerrada" tom="neutro" />
        <Faixa tom="aviso" texto={`Rota encerrada às ${hora(ativa.fimEm)}. ${pendentes} ponto(s) sobem sozinhos quando houver sinal.`} />
      </View>
    );
  }

  // rota ativa neste chamado
  if (ativa) {
    function confirmarChegada() {
      Alert.alert('Cheguei ao cliente', 'Encerrar o registro do trajeto agora?', [
        { text: 'Cancelar', style: 'cancel' },
        {
          text: 'Encerrar',
          onPress: async () => {
            setOcupado(true);
            await chegar();
            setOcupado(false);
          },
        },
      ]);
    }
    return (
      <View style={caixa}>
        {titulo}
        <Etiqueta texto="Rota ativa" tom="ok" />
        <Text style={{ color: t.suave }}>
          Desde as {hora(ativa.inicio)}
          {km != null ? ` · ${km.toLocaleString('pt-BR')} km` : ''} · {pendentes} ponto(s) aguardando envio
        </Text>
        {semPermissao ? <Faixa tom="erro" texto="Sem permissão de localização: o trajeto não está sendo registrado. Libere nas configurações do aparelho." /> : null}
        {!semPermissao && ativa.modo === 'primeiro-plano' ? (
          <Faixa tom="aviso" texto="Neste modo o trajeto só é registrado com o app aberto. No app instalado, ele segue com a tela apagada." />
        ) : null}
        {!online ? <Faixa tom="aviso" texto="Sem internet: os pontos ficam guardados e sobem quando o sinal voltar." /> : null}
        <Botao titulo="Cheguei ao cliente" carregando={ocupado} onPress={confirmarChegada} />
      </View>
    );
  }

  // sem rota
  async function comecar() {
    setErro('');
    if (!ciente) {
      router.push({ pathname: '/rota-ciencia', params: { chamadoId } });
      return;
    }
    setOcupado(true);
    const r = await iniciar(chamadoId);
    setOcupado(false);
    if (!r.ok) {
      if (r.precisaCiencia) router.push({ pathname: '/rota-ciencia', params: { chamadoId } });
      else setErro(r.motivo);
    }
  }
  return (
    <View style={caixa}>
      {titulo}
      <Text style={{ color: t.suave, fontSize: 13 }}>
        A localização só é registrada entre &quot;Iniciar deslocamento&quot; e &quot;Cheguei ao cliente&quot;.
      </Text>
      {ultimaRota && ultimaRota.chamadoId === chamadoId ? (
        <Text style={{ color: t.suave, fontSize: 13 }}>
          Última rota deste chamado: {ultimaRota.km.toLocaleString('pt-BR')} km, {ultimaRota.pontos} ponto(s).
        </Text>
      ) : null}
      {erro ? <Faixa tom="erro" texto={erro} /> : null}
      {!online ? <Faixa tom="aviso" texto="Sem internet: para iniciar o deslocamento é preciso ter sinal." /> : null}
      <Botao titulo="Iniciar deslocamento" desabilitado={!online} carregando={ocupado} onPress={comecar} />
    </View>
  );
}
