// Leitor de código de barras (peça) e QR (etiqueta do equipamento).
// Consulta o servidor em /api/campo/peca e /api/campo/equipamento, que exigem internet.
import { CameraView, useCameraPermissions } from 'expo-camera';
import { Stack } from 'expo-router';
import { useRef, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';

import { Botao, Campo, Etiqueta, Faixa } from '@/components/ui';
import { ApiError, api } from '@/lib/api';
import { useCampo } from '@/lib/campo';
import { espaco, raio, useTema } from '@/theme';

const PREFIXO_EQ = 'RENO:EQ:';

type Peca = { id: string; sku: string; barcode?: string; nome: string; saldo: number; minimo: number; critico: boolean; local?: string };
type Equip = Record<string, any>;
type Resultado = { tipo: 'peca'; codigo: string; dado: Peca } | { tipo: 'equipamento'; codigo: string; dado: Equip };

export default function Leitor() {
  const t = useTema();
  const { online } = useCampo();
  const [permissao, pedirPermissao] = useCameraPermissions();
  const [lendo, setLendo] = useState(true);
  const [carregando, setCarregando] = useState(false);
  const [erro, setErro] = useState('');
  const [resultado, setResultado] = useState<Resultado | null>(null);
  const [manual, setManual] = useState('');
  const trava = useRef(false); // a câmera dispara várias leituras do mesmo código

  async function consultar(bruto: string) {
    const codigo = bruto.trim();
    if (!codigo || trava.current) return;
    trava.current = true;
    setLendo(false);
    setErro('');
    setResultado(null);
    if (!online) {
      setErro('A consulta precisa de internet. Tente de novo quando o sinal voltar.');
      trava.current = false;
      return;
    }
    setCarregando(true);
    try {
      if (codigo.toUpperCase().startsWith(PREFIXO_EQ)) {
        const r = await api<{ data: Equip }>(`/api/campo/equipamento?codigo=${encodeURIComponent(codigo)}`);
        setResultado({ tipo: 'equipamento', codigo, dado: r.data });
      } else {
        const r = await api<{ data: Peca }>(`/api/campo/peca?codigo=${encodeURIComponent(codigo)}`);
        setResultado({ tipo: 'peca', codigo, dado: r.data });
      }
    } catch (e) {
      if (e instanceof ApiError && e.semRede) setErro('Sem conexão com o servidor. Tente de novo.');
      else if (e instanceof ApiError && e.status === 404) setErro(`Código ${codigo} não encontrado.`);
      else if (e instanceof ApiError && e.status === 403) setErro('Você não tem acesso a esse equipamento: ele não está em um chamado seu.');
      else setErro(e instanceof Error ? e.message : 'Não foi possível consultar agora.');
    } finally {
      setCarregando(false);
    }
  }

  function novaLeitura() {
    trava.current = false;
    setResultado(null);
    setErro('');
    setManual('');
    setLendo(true);
  }

  if (!permissao) return <View style={{ flex: 1, backgroundColor: t.fundo }} />;

  return (
    <ScrollView style={{ backgroundColor: t.fundo }} contentContainerStyle={{ padding: espaco.g, gap: espaco.g }} keyboardShouldPersistTaps="handled">
      <Stack.Screen options={{ title: 'Ler código' }} />
      {!permissao.granted ? (
        <View style={{ gap: 8 }}>
          <Text style={{ color: t.texto }}>
            Para ler o código de barras da peça ou o QR do equipamento, o app precisa usar a câmera.
          </Text>
          <Botao titulo="Permitir câmera" onPress={pedirPermissao} />
        </View>
      ) : lendo ? (
        <View style={[s.camera, { borderColor: t.borda }]}>
          <CameraView
            style={StyleSheet.absoluteFill}
            facing="back"
            barcodeScannerSettings={{ barcodeTypes: ['qr', 'ean13', 'ean8', 'code128', 'code39', 'upc_a', 'upc_e'] }}
            onBarcodeScanned={({ data }) => void consultar(data)}
          />
        </View>
      ) : null}
      {lendo && permissao.granted ? <Text style={{ color: t.suave, textAlign: 'center' }}>Aponte para o código de barras da peça ou para o QR do equipamento.</Text> : null}

      {!online ? <Faixa tom="aviso" texto="Sem internet. A consulta de peça e equipamento só funciona com sinal." /> : null}
      {erro ? <Faixa tom="erro" texto={erro} /> : null}
      {carregando ? <Text style={{ color: t.suave }}>Consultando…</Text> : null}

      {resultado?.tipo === 'peca' ? <CartaoPeca p={resultado.dado} /> : null}
      {resultado?.tipo === 'equipamento' ? <CartaoEquipamento e={resultado.dado} /> : null}

      {!lendo ? <Botao titulo="Ler outro código" onPress={novaLeitura} /> : null}

      <View style={{ gap: 8 }}>
        <Campo rotulo="Digitar o código" value={manual} onChangeText={setManual} autoCapitalize="characters" autoCorrect={false} placeholder="SKU, código de barras ou etiqueta EQ-…" />
        <Botao titulo="Consultar" variante="contorno" onPress={() => void consultar(manual)} desabilitado={!manual.trim()} />
      </View>
    </ScrollView>
  );
}

function CartaoPeca({ p }: { p: Peca }) {
  const t = useTema();
  return (
    <View style={[s.cartao, { backgroundColor: t.cartao, borderColor: t.borda }]}>
      <Etiqueta texto={p.critico ? 'Estoque crítico' : 'Peça'} tom={p.critico ? 'aviso' : 'neutro'} />
      <Text style={{ color: t.texto, fontSize: 18, fontWeight: '700' }}>{p.nome}</Text>
      <Text style={{ color: t.suave }}>SKU {p.sku}{p.barcode ? ` · código ${p.barcode}` : ''}</Text>
      <Text style={{ color: t.texto }}>Saldo: {p.saldo} (mínimo {p.minimo})</Text>
      {p.local ? <Text style={{ color: t.suave }}>Local: {p.local}</Text> : null}
    </View>
  );
}

function CartaoEquipamento({ e }: { e: Equip }) {
  const t = useTema();
  const eq = e.equipamento ?? e;
  const cli = e.cliente;
  const man = e.manutencao;
  const linhas: [string, any][] = [
    ['Etiqueta', eq.etiqueta],
    ['Marca', eq.marca],
    ['Modelo', eq.modelo],
    ['Nº de série', eq.numero_serie ?? eq.numeroSerie],
    ['Local', eq.local ?? eq.localizacao],
  ];
  return (
    <View style={[s.cartao, { backgroundColor: t.cartao, borderColor: t.borda }]}>
      <Etiqueta texto="Equipamento" />
      {cli ? <Text style={{ color: t.texto, fontSize: 18, fontWeight: '700' }}>{typeof cli === 'string' ? cli : cli.nome ?? cli.name}</Text> : null}
      {linhas
        .filter(([, v]) => v)
        .map(([k, v]) => (
          <Text key={k} style={{ color: t.texto }}>
            {k}: {String(v)}
          </Text>
        ))}
      {man ? <Text style={{ color: t.suave }}>Manutenção: {typeof man === 'string' ? man : JSON.stringify(man)}</Text> : null}
    </View>
  );
}

const s = StyleSheet.create({
  camera: { height: 320, borderRadius: raio, borderWidth: 1, overflow: 'hidden' },
  cartao: { borderWidth: 1, borderRadius: raio, padding: 14, gap: 6 },
});
