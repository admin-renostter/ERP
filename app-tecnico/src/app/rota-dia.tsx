import { Stack } from 'expo-router';
import { useEffect, useState } from 'react';
import { ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import Svg, { Circle, Polyline } from 'react-native-svg';

import { Botao, Etiqueta, Faixa } from '@/components/ui';
import { api, ApiError } from '@/lib/api';
import { useCampo } from '@/lib/campo';
import { gravarJson, lerJson } from '@/lib/kv';
import { espaco, raio, useTema } from '@/theme';

type PontoTraj = { latitude: number; longitude: number; registrado_em: string };
type RotaDia = {
  id: string;
  chamado_id: string | null;
  status: string;
  inicio_em: string;
  fim_em: string | null;
  distancia_km: number;
  pontos: number;
  trajeto: PontoTraj[];
};
type Resposta = { dia: string; rotas: RotaDia[]; totalKm: number };
type Carga = { dia: string; dados: Resposta | null; erro: string; doCache: boolean };

// "hoje" no horário de Brasília (UTC-3, sem horário de verão desde 2019)
const hojeBR = () => new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 10);
function somarDias(dia: string, n: number) {
  const d = new Date(`${dia}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
const rotuloDia = (dia: string) => dia.split('-').reverse().join('/');
function hora(iso?: string | null) {
  if (!iso) return '—';
  const d = new Date(iso);
  return isNaN(d.getTime()) ? '—' : d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
}
const km = (n: number) => `${(Number(n) || 0).toLocaleString('pt-BR', { maximumFractionDigits: 2 })} km`;

// Desenho simples do trajeto (sem mapa de fundo e sem chave de API): o traço escalado para caber na caixa.
function Trajeto({ pontos, largura }: { pontos: PontoTraj[]; largura: number }) {
  const t = useTema();
  const alt = 180;
  if (pontos.length < 2) {
    return <Text style={{ color: t.suave, fontSize: 13 }}>Poucos pontos para desenhar o trajeto.</Text>;
  }
  const lats = pontos.map((p) => Number(p.latitude));
  const lons = pontos.map((p) => Number(p.longitude));
  const minLat = Math.min(...lats), maxLat = Math.max(...lats);
  const minLon = Math.min(...lons), maxLon = Math.max(...lons);
  const corrige = Math.cos(((minLat + maxLat) / 2) * (Math.PI / 180)); // a longitude "encolhe" longe do equador
  const spanX = Math.max((maxLon - minLon) * corrige, 1e-6);
  const spanY = Math.max(maxLat - minLat, 1e-6);
  const margem = 14;
  const escala = Math.min((largura - 2 * margem) / spanX, (alt - 2 * margem) / spanY);
  const x = (lon: number) => margem + (lon - minLon) * corrige * escala + (largura - 2 * margem - spanX * escala) / 2;
  const y = (lat: number) => margem + (maxLat - lat) * escala + (alt - 2 * margem - spanY * escala) / 2;
  const linha = pontos.map((p) => `${x(Number(p.longitude)).toFixed(1)},${y(Number(p.latitude)).toFixed(1)}`).join(' ');
  const ini = pontos[0], fim = pontos[pontos.length - 1];
  return (
    <Svg width={largura} height={alt} accessibilityLabel="Trajeto da rota">
      <Polyline points={linha} fill="none" stroke={t.primaria} strokeWidth={3} strokeLinejoin="round" strokeLinecap="round" />
      <Circle cx={x(Number(ini.longitude))} cy={y(Number(ini.latitude))} r={6} fill={t.ok} />
      <Circle cx={x(Number(fim.longitude))} cy={y(Number(fim.latitude))} r={6} fill={t.erro} />
    </Svg>
  );
}

export default function RotaDiaTela() {
  const t = useTema();
  const { width } = useWindowDimensions();
  const { online } = useCampo();
  const [dia, setDia] = useState(hojeBR());
  const [carga, setCarga] = useState<Carga | null>(null);

  // A tela só guarda o resultado já pronto de cada dia; "carregando" é só "ainda não chegou o deste dia".
  useEffect(() => {
    let vivo = true;
    (async () => {
      const chave = `rota_dia_${dia}`;
      let resultado: Carga;
      try {
        const r = await api<Resposta>(`/api/campo/rotas?dia=${dia}`);
        void gravarJson(chave, r);
        resultado = { dia, dados: r, erro: '', doCache: false };
      } catch (e) {
        const guardado = await lerJson<Resposta | null>(chave, null);
        resultado = {
          dia,
          dados: guardado,
          doCache: !!guardado,
          erro: guardado ? '' : e instanceof ApiError && e.status !== 0 ? e.message : 'Sem internet e sem dados guardados para este dia.',
        };
      }
      if (vivo) setCarga(resultado);
    })();
    return () => {
      vivo = false;
    };
  }, [dia]);

  const pronta = carga && carga.dia === dia ? carga : null;
  const dados = pronta?.dados ?? null;
  const largura = Math.min(width, 640) - 2 * espaco.g - 2;
  const hoje = hojeBR();

  return (
    <ScrollView style={{ backgroundColor: t.fundo }} contentContainerStyle={{ padding: espaco.g, gap: espaco.g }}>
      <Stack.Screen options={{ title: 'Rota do dia' }} />
      <View style={s.linha}>
        <View style={{ flex: 1 }}>
          <Botao titulo="‹ Dia anterior" variante="contorno" onPress={() => setDia(somarDias(dia, -1))} />
        </View>
        <Text style={{ color: t.texto, fontWeight: '700', fontSize: 16 }}>{dia === hoje ? 'Hoje' : rotuloDia(dia)}</Text>
        <View style={{ flex: 1 }}>
          <Botao titulo="Próximo ›" variante="contorno" desabilitado={dia >= hoje} onPress={() => setDia(somarDias(dia, 1))} />
        </View>
      </View>

      {!online && !pronta?.doCache ? <Faixa tom="aviso" texto="Sem internet: mostrando só o que já foi aberto neste aparelho." /> : null}
      {pronta?.doCache ? <Faixa tom="aviso" texto="Sem sinal: este é o último resumo guardado neste aparelho." /> : null}
      {pronta?.erro ? <Faixa tom="erro" texto={pronta.erro} /> : null}
      {!pronta ? <Text style={{ color: t.suave }}>Carregando…</Text> : null}

      {dados ? (
        <>
          <View style={[s.cartao, { backgroundColor: t.cartao, borderColor: t.borda }]}>
            <Text style={{ color: t.suave, fontSize: 13 }}>Total do dia</Text>
            <Text style={{ color: t.texto, fontSize: 28, fontWeight: '700' }}>{km(dados.totalKm)}</Text>
            <Text style={{ color: t.suave, fontSize: 13 }}>{dados.rotas.length} rota(s)</Text>
          </View>
          {dados.rotas.length === 0 ? <Text style={{ color: t.suave, textAlign: 'center' }}>Nenhum deslocamento registrado neste dia.</Text> : null}
          {dados.rotas.map((r) => (
            <View key={r.id} style={[s.cartao, { backgroundColor: t.cartao, borderColor: t.borda }]}>
              <View style={s.linha}>
                <Text style={{ color: t.texto, fontWeight: '700' }}>
                  {hora(r.inicio_em)} – {hora(r.fim_em)}
                </Text>
                <Etiqueta texto={r.status === 'ativa' ? 'Em andamento' : r.status === 'finalizada' ? 'Encerrada' : r.status} tom={r.status === 'ativa' ? 'ok' : 'neutro'} />
              </View>
              <Text style={{ color: t.suave }}>
                {km(r.distancia_km)} · {r.pontos} ponto(s){r.chamado_id ? ` · chamado ${r.chamado_id}` : ''}
              </Text>
              <Trajeto pontos={r.trajeto} largura={largura} />
              <Text style={{ color: t.suave, fontSize: 12 }}>Verde: partida. Vermelho: chegada.</Text>
            </View>
          ))}
        </>
      ) : null}
    </ScrollView>
  );
}

const s = StyleSheet.create({
  linha: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  cartao: { borderWidth: 1, borderRadius: raio, padding: 14, gap: 6 },
});
