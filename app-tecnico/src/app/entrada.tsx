// Entrada de estoque por leitura de código de barras (administrador): avulsa ou conferindo um pedido de compra.
// Precisa de internet: a conferência contra o pedido é feita no servidor.
import { CameraView, useCameraPermissions } from 'expo-camera';
import * as Crypto from 'expo-crypto';
import { Stack } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';

import { Botao, Campo, Etiqueta, Faixa } from '@/components/ui';
import { ApiError, api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useCampo } from '@/lib/campo';
import { espaco, raio, useTema } from '@/theme';

type Peca = { id: string; sku: string | null; barcode?: string | null; nome: string; saldo: number; minimo: number; critico: boolean };
type ItemPedido = { produtoId: string; nome: string; sku: string | null; pedido: number; recebido: number };
type Pedido = { id: string; numero: string; fornecedor: string; status: string; itens: ItemPedido[] };

export default function Entrada() {
  const t = useTema();
  const { usuario } = useAuth();
  const { online } = useCampo();
  const [permissao, pedirPermissao] = useCameraPermissions();
  const [pedidos, setPedidos] = useState<Pedido[]>([]);
  const [pedidoId, setPedidoId] = useState<string | null>(null);
  const [lendo, setLendo] = useState(true);
  const [peca, setPeca] = useState<Peca | null>(null);
  const [qtd, setQtd] = useState(1);
  const [nota, setNota] = useState('');
  const [manual, setManual] = useState('');
  const [erro, setErro] = useState('');
  const [ok, setOk] = useState('');
  const [ocupado, setOcupado] = useState(false);
  const trava = useRef(false);
  const uidAcao = useRef('');

  const admin = usuario?.role === 'admin' || usuario?.role === 'superadmin';
  const pedido = pedidos.find((p) => p.id === pedidoId) ?? null;
  const item = pedido && peca ? pedido.itens.find((i) => i.produtoId === peca.id) : null;
  const falta = item ? Math.max(0, item.pedido - item.recebido) : null;

  const carregarPedidos = useCallback(async () => {
    if (!admin) return;
    try {
      const r = await api<{ data: Pedido[] }>('/api/campo/pedidos');
      setPedidos(r.data ?? []);
    } catch (e) {
      if (!(e instanceof ApiError && e.semRede)) setErro(e instanceof Error ? e.message : 'Não foi possível carregar os pedidos.');
    }
  }, [admin]);

  useEffect(() => {
    void carregarPedidos();
  }, [carregarPedidos]);

  async function consultar(bruto: string) {
    const codigo = bruto.trim();
    if (!codigo || trava.current) return;
    trava.current = true;
    setLendo(false);
    setErro('');
    setOk('');
    if (!online) {
      setErro('A entrada precisa de internet. Tente de novo quando o sinal voltar.');
      trava.current = false;
      return;
    }
    try {
      const r = await api<{ data: Peca }>(`/api/campo/peca?codigo=${encodeURIComponent(codigo)}`);
      setPeca(r.data);
      uidAcao.current = 'e' + Crypto.randomUUID().replace(/-/g, '');
      const it = pedido?.itens.find((i) => i.produtoId === r.data.id);
      setQtd(it ? Math.max(1, it.pedido - it.recebido) : 1);
    } catch (e) {
      setErro(e instanceof ApiError && e.status === 404 ? `Código ${codigo} não encontrado.` : e instanceof Error ? e.message : 'Não foi possível consultar.');
    }
  }

  function novaLeitura() {
    trava.current = false;
    setPeca(null);
    setManual('');
    setErro('');
    setLendo(true);
  }

  async function confirmar() {
    if (!peca) return;
    setOcupado(true);
    setErro('');
    try {
      const r = await api<{ data: { produto: string; quantidade: number; saldoApos: number; pedido: string | null } }>('/api/campo/estoque/entrada', {
        metodo: 'POST',
        corpo: { uid: uidAcao.current, codigo: peca.sku || peca.barcode || '', quantidade: qtd, pedidoId: pedidoId ?? undefined, nota: pedido ? undefined : nota.trim() || undefined },
      });
      const d = r.data;
      setOk(`Entrada: ${d.quantidade}x ${d.produto}. Saldo agora ${d.saldoApos}${d.pedido ? ` (pedido ${d.pedido})` : ''}.`);
      setNota('');
      novaLeitura();
      await carregarPedidos();
    } catch (e) {
      setErro(e instanceof ApiError && e.semRede ? 'Sem conexão. Toque em Confirmar de novo quando o sinal voltar: a entrada não será repetida.' : e instanceof Error ? e.message : 'Não foi possível dar entrada.');
    } finally {
      setOcupado(false);
    }
  }

  if (!admin) {
    return (
      <View style={{ flex: 1, padding: espaco.g, backgroundColor: t.fundo }}>
        <Stack.Screen options={{ title: 'Entrada de estoque' }} />
        <Text style={{ color: t.texto }}>Só administrador registra entrada de estoque pelo app.</Text>
      </View>
    );
  }
  if (!permissao) return <View style={{ flex: 1, backgroundColor: t.fundo }} />;

  return (
    <ScrollView style={{ backgroundColor: t.fundo }} contentContainerStyle={{ padding: espaco.g, gap: espaco.g }} keyboardShouldPersistTaps="handled">
      <Stack.Screen options={{ title: 'Entrada de estoque' }} />
      {!online ? <Faixa tom="aviso" texto="Sem internet. A entrada de estoque só funciona com sinal." /> : null}
      {ok ? <Faixa tom="ok" texto={ok} /> : null}
      {erro ? <Faixa tom="erro" texto={erro} /> : null}

      <View style={{ gap: 8 }}>
        <Text style={{ color: t.texto, fontWeight: '700' }}>Receber de qual pedido?</Text>
        <Botao titulo="Entrada avulsa (sem pedido)" variante={pedidoId === null ? 'primario' : 'contorno'} onPress={() => setPedidoId(null)} />
        {pedidos.map((p) => (
          <Botao key={p.id} titulo={`${p.numero} · ${p.fornecedor || 'sem fornecedor'}${p.status === 'parcial' ? ' (parcial)' : ''}`} variante={p.id === pedidoId ? 'primario' : 'contorno'} onPress={() => setPedidoId(p.id)} />
        ))}
      </View>

      {pedido ? (
        <View style={[s.cartao, { backgroundColor: t.cartao, borderColor: t.borda }]}>
          <Text style={{ color: t.texto, fontWeight: '700' }}>Falta receber</Text>
          {pedido.itens.map((i) => (
            <Text key={i.produtoId} style={{ color: i.recebido >= i.pedido ? t.ok : t.texto }}>
              {i.nome}: {i.recebido} de {i.pedido}
            </Text>
          ))}
        </View>
      ) : null}

      {!peca ? (
        <>
          {!permissao.granted ? (
            <Botao titulo="Permitir câmera" onPress={pedirPermissao} />
          ) : lendo ? (
            <View style={[s.camera, { borderColor: t.borda }]}>
              <CameraView
                style={StyleSheet.absoluteFill}
                facing="back"
                barcodeScannerSettings={{ barcodeTypes: ['ean13', 'ean8', 'code128', 'code39', 'upc_a', 'upc_e', 'qr'] }}
                onBarcodeScanned={({ data }) => void consultar(data)}
              />
            </View>
          ) : null}
          <View style={{ gap: 8 }}>
            <Campo rotulo="Ou digite o código" value={manual} onChangeText={setManual} autoCapitalize="characters" autoCorrect={false} placeholder="SKU ou código de barras" />
            <Botao titulo="Consultar" variante="contorno" onPress={() => void consultar(manual)} desabilitado={!manual.trim()} />
          </View>
        </>
      ) : (
        <View style={[s.cartao, { backgroundColor: t.cartao, borderColor: t.borda }]}>
          <Etiqueta texto={peca.critico ? 'Estoque crítico' : 'Peça'} tom={peca.critico ? 'aviso' : 'neutro'} />
          <Text style={{ color: t.texto, fontSize: 18, fontWeight: '700' }}>{peca.nome}</Text>
          <Text style={{ color: t.suave }}>SKU {peca.sku} · saldo atual {peca.saldo}</Text>
          {pedido && !item ? <Faixa tom="erro" texto="Essa peça não faz parte do pedido escolhido." /> : null}
          {pedido && item && falta === 0 ? <Faixa tom="aviso" texto="Esse item já foi recebido por completo." /> : null}
          <View style={s.qtd}>
            <Botao titulo="−" variante="contorno" onPress={() => setQtd((q) => Math.max(1, q - 1))} desabilitado={qtd <= 1} />
            <Text style={{ color: t.texto, fontSize: 22, fontWeight: '700', minWidth: 48, textAlign: 'center' }}>{qtd}</Text>
            <Botao titulo="+" variante="contorno" onPress={() => setQtd((q) => (falta != null ? Math.min(falta, q + 1) : q + 1))} desabilitado={falta != null && qtd >= falta} />
          </View>
          {!pedido ? <Campo rotulo="Nota fiscal (opcional)" value={nota} onChangeText={setNota} autoCapitalize="characters" /> : null}
          <Botao titulo={`Confirmar entrada de ${qtd}`} onPress={confirmar} carregando={ocupado} desabilitado={!!pedido && (!item || falta === 0)} />
          <Botao titulo="Cancelar" variante="contorno" onPress={novaLeitura} />
        </View>
      )}
    </ScrollView>
  );
}

const s = StyleSheet.create({
  camera: { height: 300, borderRadius: raio, borderWidth: 1, overflow: 'hidden' },
  cartao: { borderWidth: 1, borderRadius: raio, padding: 14, gap: 8 },
  qtd: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 12 },
});
