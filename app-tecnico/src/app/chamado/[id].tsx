import { Link, Stack, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Image, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { Deslocamento } from '@/components/deslocamento';
import { PedirDataPeca, type PedidoPeca } from '@/components/pedir-data-peca';
import { ReagendarVisita } from '@/components/reagendar-visita';
import { Botao, Campo, Etiqueta, Faixa, formatarData, tomDoStatus } from '@/components/ui';
import { STATUS_TECNICO } from '@/config';
import { useCampo } from '@/lib/campo';
import { formatarDia } from '@/lib/data-retorno';
import { escolherFoto } from '@/lib/foto';
import { chamadoEncerrado } from '@/lib/reagendamento';
import { rotuloAtualizacao, useAgora } from '@/lib/tempo';
import { espaco, raio, useTema } from '@/theme';

export default function ChamadoTela() {
  const t = useTema();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { chamados, fila, enfileirar, geradoEm, online } = useCampo();
  const agora = useAgora();
  const c = chamados.find((x) => x.id === id);
  const [texto, setTexto] = useState('');
  const [fotos, setFotos] = useState<string[]>([]);
  const [erro, setErro] = useState('');
  const [pedindoPeca, setPedindoPeca] = useState(false);

  if (!c) {
    return (
      <View style={{ flex: 1, padding: espaco.g }}>
        <Text style={{ color: t.suave }}>Este chamado não está mais na sua lista. Volte e atualize.</Text>
      </View>
    );
  }

  const pendentes = fila.filter((a) => a.chamadoId === c.id);
  // o status que o escritório tinha quando o técnico abriu a tela: se mudar até o envio, a ação vira comentário interno
  const statusVisto = c.status;
  // a data de retorno já informada neste aparelho e ainda não enviada (a mais recente)
  const esperaPendente = pendentes.filter((a) => a.tipo === 'status' && a.statusNovo === 'Aguardando Peça' && a.retornoPrevisto).pop();

  async function mudarStatus(novo: string) {
    if (novo === statusVisto) return;
    setErro('');
    if (novo === 'Aguardando Peça') {
      setPedindoPeca(true); // a data prevista de retorno é obrigatória: o status só entra depois do pop-up
      return;
    }
    await enfileirar({ tipo: 'status', chamadoId: c!.id, statusVisto, statusNovo: novo });
  }

  // vale tanto para entrar em "Aguardando Peça" quanto para trocar a data de quem já está nele
  async function confirmarPeca(p: PedidoPeca) {
    setPedindoPeca(false);
    setErro('');
    await enfileirar({
      tipo: 'status',
      chamadoId: c!.id,
      statusVisto,
      statusNovo: 'Aguardando Peça',
      retornoPrevisto: p.retornoPrevisto,
      ...(p.peca ? { peca: p.peca } : {}),
    });
  }

  async function anexar(origem: 'camera' | 'galeria') {
    setErro('');
    if (fotos.length >= 3) {
      setErro('No máximo 3 fotos por envio.');
      return;
    }
    const r = await escolherFoto(origem);
    if (r.ok) setFotos((f) => [...f, r.url]);
    else if (!r.cancelou) setErro(r.motivo);
  }

  async function enviar() {
    const msg = texto.trim();
    if (!msg && !fotos.length) {
      setErro('Escreva uma mensagem ou anexe uma foto.');
      return;
    }
    setErro('');
    const ok = fotos.length
      ? await enfileirar({ tipo: 'foto', chamadoId: c!.id, texto: msg, fotos })
      : await enfileirar({ tipo: 'comentario', chamadoId: c!.id, texto: msg });
    if (ok) {
      setTexto('');
      setFotos([]);
    }
  }

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: t.fundo }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Stack.Screen options={{ title: `Chamado #${c.numero}` }} />
      <PedirDataPeca visivel={pedindoPeca} onConfirmar={confirmarPeca} onCancelar={() => setPedindoPeca(false)} />
      <ScrollView contentContainerStyle={{ padding: espaco.g, gap: espaco.g }} keyboardShouldPersistTaps="handled">
        <View style={{ gap: 6 }}>
          <Etiqueta texto={c.status} tom={tomDoStatus(c.status)} />
          {esperaPendente ? (
            <Text style={{ color: t.aviso, fontSize: 13 }}>Peça prevista para {formatarDia(esperaPendente.retornoPrevisto)} · aguardando envio</Text>
          ) : null}
          <Text style={{ color: t.texto, fontSize: 20, fontWeight: '700' }}>{c.titulo}</Text>
          <Text style={{ color: t.suave }}>
            {c.cliente}
            {c.endereco ? `\n${c.endereco}` : ''}
          </Text>
          {c.descricao ? <Text style={{ color: t.texto, marginTop: 6 }}>{c.descricao}</Text> : null}
          <Text style={{ color: t.suave, fontSize: 12, marginTop: 4 }}>
            {online ? '' : 'Sem internet · '}
            {rotuloAtualizacao(geradoEm, agora).texto}
          </Text>
        </View>

        <Deslocamento chamadoId={c.id} />

        {chamadoEncerrado(c.status) ? null : <ReagendarVisita chamadoId={c.id} />}

        <Link href={{ pathname: '/leitor', params: { chamadoId: c.id } }} asChild>
          <Pressable accessibilityRole="button" style={[s.lerPeca, { borderColor: t.primaria }]}>
            <Text style={{ color: t.primaria, fontWeight: '600', fontSize: 16 }}>Lançar peça (ler código de barras)</Text>
          </Pressable>
        </Link>

        <View style={{ gap: 8 }}>
          <Text style={[s.titulo, { color: t.texto }]}>Mudar status</Text>
          <View style={s.linhaQuebra}>
            {STATUS_TECNICO.map((st) => (
              <View key={st} style={{ flexGrow: 1 }}>
                <Botao titulo={st} variante={st === c.status ? 'primario' : 'contorno'} desabilitado={st === c.status} onPress={() => mudarStatus(st)} />
              </View>
            ))}
          </View>
          {c.status === 'Aguardando Peça' ? (
            <Botao titulo="Alterar data de retorno da peça" variante="contorno" onPress={() => setPedindoPeca(true)} />
          ) : null}
        </View>

        {pendentes.length ? (
          <Faixa tom="aviso" texto={`${pendentes.length} ação(ões) deste chamado aguardando envio. Elas sobem sozinhas quando houver sinal.`} />
        ) : null}

        <View style={{ gap: 8 }}>
          <Text style={[s.titulo, { color: t.texto }]}>Comentar ou anexar foto</Text>
          {erro ? <Faixa tom="erro" texto={erro} /> : null}
          <Campo rotulo="Mensagem" value={texto} onChangeText={setTexto} multiline placeholder="O que foi feito, o que falta…" />
          {fotos.length ? (
            <View style={s.linhaQuebra}>
              {fotos.map((f, i) => (
                <Image key={i} source={{ uri: f }} style={{ width: 88, height: 88, borderRadius: raio }} />
              ))}
            </View>
          ) : null}
          <View style={s.linhaQuebra}>
            <View style={{ flexGrow: 1 }}>
              <Botao titulo="Tirar foto" variante="contorno" onPress={() => anexar('camera')} />
            </View>
            <View style={{ flexGrow: 1 }}>
              <Botao titulo="Da galeria" variante="contorno" onPress={() => anexar('galeria')} />
            </View>
          </View>
          <Botao titulo="Enviar" onPress={enviar} />
        </View>

        <View style={{ gap: 8 }}>
          <Text style={[s.titulo, { color: t.texto }]}>Histórico</Text>
          {pendentes
            .filter((a) => a.tipo !== 'status')
            .map((a) => (
              <View key={a.uid} style={[s.balao, { backgroundColor: t.avisoFundo, borderColor: t.borda }]}>
                <Text style={{ color: t.aviso, fontSize: 12 }}>Aguardando envio · {formatarData(a.em)}</Text>
                <Text style={{ color: t.texto }}>{a.tipo === 'peca' ? `Peça: ${a.quantidade}x ${a.produtoNome ?? ''}` : a.texto || (a.fotos?.length ? `${a.fotos.length} foto(s)` : '')}</Text>
              </View>
            ))}
          {[...c.comentarios].reverse().map((m) => (
            <View key={m.id} style={[s.balao, { backgroundColor: t.cartao, borderColor: t.borda }]}>
              <Text style={{ color: t.suave, fontSize: 12 }}>
                {m.autor} · {formatarData(m.offlineEm || m.em)}
                {m.interno ? ' · interno' : ''}
                {m.temFoto ? ' · com foto' : ''}
              </Text>
              <Text style={{ color: t.texto }}>{m.texto}</Text>
            </View>
          ))}
          {!c.comentarios.length && !pendentes.length ? <Text style={{ color: t.suave }}>Nenhum comentário ainda.</Text> : null}
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const s = StyleSheet.create({
  titulo: { fontSize: 16, fontWeight: '700' },
  linhaQuebra: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  lerPeca: { minHeight: 48, borderWidth: 1, borderRadius: raio, alignItems: 'center', justifyContent: 'center' },
  balao: { borderWidth: 1, borderRadius: raio, padding: 10, gap: 2 },
});
