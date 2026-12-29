// Reagendamento da visita no app do técnico: ele propõe uma nova data ou responde ao pedido do cliente (a outra parte precisa
// aceitar para a visita mudar). Precisa de internet: o servidor confere a agenda e os prazos na hora. A regra fica toda no
// servidor; as regras e mensagens daqui (src/lib/reagendamento.ts) só evitam a ida e volta.
import { useCallback, useEffect, useState } from 'react';
import { Alert, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { Botao, Campo, Faixa } from '@/components/ui';
import { ApiError, api } from '@/lib/api';
import { useCampo } from '@/lib/campo';
import { atalhos, formatarDia, mascaraData } from '@/lib/data-retorno';
import {
  formatarDataHora,
  formatarJanela,
  mascaraHora,
  montarRecusa,
  textoPedido,
  textoUltimo,
  urlPedido,
  urlReagendamento,
  validarProposta,
  type Contraproposta,
  type Estado,
  type Proposta,
} from '@/lib/reagendamento';
import { espaco, raio, useTema } from '@/theme';

const FALHA = 'Não foi possível concluir agora. Tente de novo.';

type Modo = 'propor' | 'recusar';
type Envio = { proposta?: Proposta; motivo?: string; contraproposta?: Contraproposta | null };

// O formulário só existe enquanto o pop-up está aberto: cada abertura começa com os campos limpos.
function Formulario({ modo, onEnviar, onCancelar }: { modo: Modo; onEnviar: (e: Envio) => Promise<string | null>; onCancelar: () => void }) {
  const t = useTema();
  const [data, setData] = useState('');
  const [hora, setHora] = useState('');
  const [fimHora, setFimHora] = useState('');
  const [motivo, setMotivo] = useState('');
  const [erro, setErro] = useState('');
  const [enviando, setEnviando] = useState(false);
  const recusando = modo === 'recusar';

  async function confirmar() {
    if (enviando) return;
    let envio: Envio;
    if (recusando) {
      const r = montarRecusa({ data, hora, fimHora, motivo });
      if (!r.ok) return setErro(r.erro);
      envio = { motivo: r.motivo, contraproposta: r.contraproposta };
    } else {
      const r = validarProposta({ data, hora, fimHora, motivo });
      if (!r.ok) return setErro(r.erro);
      envio = { proposta: r.proposta };
    }
    setErro('');
    setEnviando(true);
    const e = await onEnviar(envio);
    setEnviando(false);
    if (e) setErro(e); // o pop-up continua aberto, com o motivo da recusa do servidor
  }

  function limpar<T>(fn: (v: T) => void) {
    return (v: T) => {
      fn(v);
      setErro('');
    };
  }

  return (
    <KeyboardAvoidingView style={s.fundo} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <View style={[s.caixa, { backgroundColor: t.cartao, borderColor: t.borda }]}>
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: espaco.m }}>
          <Text style={{ color: t.texto, fontSize: 18, fontWeight: '700' }}>{recusando ? 'Recusar a nova data' : 'Reagendar visita'}</Text>
          <Text style={{ color: t.suave }}>
            {recusando
              ? 'Se quiser, sugira outra data e hora: ela vira um novo pedido para a outra parte responder.'
              : 'Informe a nova data e hora e o motivo. A outra parte precisa aceitar para a visita mudar.'}
          </Text>

          {erro ? <Faixa tom="erro" texto={erro} /> : null}

          <Campo
            rotulo={recusando ? 'Sugerir outra data (opcional)' : 'Nova data'}
            value={data}
            onChangeText={limpar((x: string) => setData(mascaraData(x)))}
            placeholder="dd/mm/aaaa"
            keyboardType="number-pad"
            maxLength={10}
            accessibilityLabel="Nova data, dia, mês e ano"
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

          <View style={s.linhaQuebra}>
            <View style={{ flexGrow: 1, flexBasis: 120 }}>
              <Campo
                rotulo={recusando ? 'Hora (opcional)' : 'Hora de início'}
                value={hora}
                onChangeText={limpar((x: string) => setHora(mascaraHora(x)))}
                placeholder="hh:mm"
                keyboardType="number-pad"
                maxLength={5}
                accessibilityLabel="Hora de início"
              />
            </View>
            <View style={{ flexGrow: 1, flexBasis: 120 }}>
              <Campo
                rotulo="Fim (opcional)"
                value={fimHora}
                onChangeText={limpar((x: string) => setFimHora(mascaraHora(x)))}
                placeholder="hh:mm"
                keyboardType="number-pad"
                maxLength={5}
                accessibilityLabel="Hora de fim da visita, no mesmo dia"
              />
            </View>
          </View>

          <Campo
            rotulo={recusando ? 'Motivo (opcional)' : 'Motivo'}
            value={motivo}
            onChangeText={limpar(setMotivo)}
            placeholder={recusando ? '' : 'Ex.: a peça só chega depois'}
            maxLength={300}
          />

          <View style={s.linhaQuebra}>
            <View style={{ flexGrow: 1 }}>
              <Botao titulo={recusando ? 'Voltar' : 'Cancelar'} variante="contorno" onPress={onCancelar} desabilitado={enviando} />
            </View>
            <View style={{ flexGrow: 1 }}>
              <Botao titulo={recusando ? 'Recusar' : 'Enviar pedido'} onPress={confirmar} carregando={enviando} />
            </View>
          </View>
        </ScrollView>
      </View>
    </KeyboardAvoidingView>
  );
}

export function ReagendarVisita({ chamadoId }: { chamadoId: string }) {
  const t = useTema();
  const { online } = useCampo();
  const [estado, setEstado] = useState<Estado | null>(null);
  const [carregado, setCarregado] = useState(false);
  const [falhou, setFalhou] = useState(false);
  const [msg, setMsg] = useState<{ tom: 'ok' | 'erro'; texto: string } | null>(null);
  const [form, setForm] = useState<Modo | null>(null);
  const [ocupado, setOcupado] = useState(false);

  const carregar = useCallback(async () => {
    try {
      const r = await api<{ data: Estado }>(urlReagendamento(chamadoId));
      setEstado(r.data);
      setFalhou(false);
    } catch {
      setFalhou(true);
    } finally {
      setCarregado(true);
    }
  }, [chamadoId]);

  // abre e, quando a internet volta, tenta de novo; a resposta de outro chamado nunca sobrescreve a deste
  useEffect(() => {
    let vivo = true;
    setCarregado(false);
    setEstado(null);
    (async () => {
      try {
        const r = await api<{ data: Estado }>(urlReagendamento(chamadoId));
        if (vivo) {
          setEstado(r.data);
          setFalhou(false);
        }
      } catch {
        if (vivo) setFalhou(true);
      } finally {
        if (vivo) setCarregado(true);
      }
    })();
    return () => {
      vivo = false;
    };
  }, [chamadoId, online]);

  /** Faz a chamada e remonta o cartão com o estado verdadeiro; devolve o motivo da recusa (ou null se deu certo). */
  async function executar(fazer: () => Promise<unknown>, sucesso: string): Promise<string | null> {
    setOcupado(true);
    setMsg(null);
    let falha: string | null = null;
    try {
      await fazer();
      setMsg({ tom: 'ok', texto: sucesso });
    } catch (e) {
      falha = e instanceof ApiError ? e.message : FALHA;
      setMsg({ tom: 'erro', texto: falha });
    }
    await carregar();
    setOcupado(false);
    return falha;
  }

  async function enviar(modo: Modo, e: Envio): Promise<string | null> {
    const pend = estado?.pendente;
    const falha =
      modo === 'propor'
        ? await executar(
            () => api(urlReagendamento(chamadoId), { metodo: 'POST', corpo: { ...e.proposta } }),
            'Pedido enviado. A outra parte precisa aceitar a nova data.',
          )
        : pend
          ? await executar(
              () => api(urlPedido(pend.id, 'responder'), { metodo: 'POST', corpo: { aceitar: false, motivo: e.motivo || undefined, ...(e.contraproposta ? { contraproposta: e.contraproposta } : {}) } }),
              e.contraproposta ? 'Recusado, com nova data sugerida. A outra parte vai responder.' : 'Pedido recusado. A visita continua como estava.',
            )
          : FALHA;
    if (!falha) setForm(null);
    return falha;
  }

  function aceitar() {
    const pend = estado?.pendente;
    if (!pend) return;
    Alert.alert('Aceitar a nova data?', `A visita passa para ${formatarJanela(pend.novoInicio, pend.novoFim)}.`, [
      { text: 'Voltar', style: 'cancel' },
      {
        text: 'Aceitar',
        onPress: () => {
          executar(() => api(urlPedido(pend.id, 'responder'), { metodo: 'POST', corpo: { aceitar: true } }), `Visita remarcada para ${formatarJanela(pend.novoInicio, pend.novoFim)}.`);
        },
      },
    ]);
  }

  function cancelar() {
    const pend = estado?.pendente;
    if (!pend) return;
    Alert.alert('Cancelar o pedido?', 'A visita continua na data atual.', [
      { text: 'Voltar', style: 'cancel' },
      {
        text: 'Cancelar pedido',
        style: 'destructive',
        onPress: () => {
          executar(() => api(urlPedido(pend.id, 'cancelar'), { metodo: 'POST', corpo: { motivo: '' } }), 'Pedido cancelado. A visita continua na data atual.');
        },
      },
    ]);
  }

  if (!carregado) return null;
  const ultimo = estado && !estado.pendente && estado.historico.length ? textoUltimo(estado.historico[0]) : '';
  const nada = !estado || (!estado.visita && !estado.pendente && !ultimo);
  if (falhou && !estado) {
    return (
      <View style={[s.cartao, { backgroundColor: t.cartao, borderColor: t.borda }]}>
        <Text style={[s.titulo, { color: t.texto }]}>Reagendamento da visita</Text>
        <Text style={{ color: t.suave }}>{online ? 'Não foi possível carregar o reagendamento agora.' : 'Sem internet: o reagendamento precisa de conexão.'}</Text>
      </View>
    );
  }
  if (nada && !msg) return null;

  return (
    <View style={[s.cartao, { backgroundColor: t.cartao, borderColor: t.borda }]}>
      <Text style={[s.titulo, { color: t.texto }]}>Reagendamento da visita</Text>
      {msg ? <Faixa tom={msg.tom} texto={msg.texto} /> : null}
      {estado?.visita ? <Text style={{ color: t.texto }}>Visita: {formatarJanela(estado.visita.inicio, estado.visita.fim)}</Text> : null}
      {estado?.pendente ? (
        <View style={{ gap: 2 }}>
          <Text style={{ color: t.texto }}>{textoPedido(estado.pendente, 'tecnico')}</Text>
          {estado.pendente.expiraEm ? <Text style={{ color: t.suave, fontSize: 12 }}>Responder até {formatarDataHora(estado.pendente.expiraEm)}</Text> : null}
        </View>
      ) : ultimo ? (
        <Text style={{ color: t.suave, fontSize: 13 }}>{ultimo}</Text>
      ) : null}
      {!online ? <Faixa tom="aviso" texto="Sem internet: o reagendamento precisa de conexão." /> : null}
      <View style={s.linhaQuebra}>
        {estado?.podeResponder ? (
          <>
            <View style={{ flexGrow: 1 }}>
              <Botao titulo="Aceitar nova data" onPress={aceitar} desabilitado={!online || ocupado} />
            </View>
            <View style={{ flexGrow: 1 }}>
              <Botao titulo="Recusar" variante="contorno" onPress={() => {
                  setMsg(null);
                  setForm('recusar');
                }} desabilitado={!online || ocupado} />
            </View>
          </>
        ) : null}
        {estado?.podeSolicitar ? (
          <View style={{ flexGrow: 1 }}>
            <Botao titulo="Reagendar visita" variante="contorno" onPress={() => {
                setMsg(null);
                setForm('propor');
              }} desabilitado={!online || ocupado} />
          </View>
        ) : null}
        {estado?.podeCancelar ? (
          <View style={{ flexGrow: 1 }}>
            <Botao titulo="Cancelar pedido" variante="contorno" onPress={cancelar} desabilitado={!online || ocupado} />
          </View>
        ) : null}
      </View>

      <Modal visible={form !== null} transparent animationType="fade" onRequestClose={() => setForm(null)}>
        {form ? <Formulario modo={form} onEnviar={(e) => enviar(form, e)} onCancelar={() => setForm(null)} /> : null}
      </Modal>
    </View>
  );
}

const s = StyleSheet.create({
  cartao: { borderWidth: 1, borderRadius: raio, padding: espaco.m, gap: 8 },
  titulo: { fontSize: 16, fontWeight: '700' },
  linhaQuebra: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  fundo: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'center', padding: espaco.g },
  caixa: { borderRadius: raio, borderWidth: 1, padding: espaco.g, maxHeight: '90%' },
  atalho: { minHeight: 40, borderWidth: 1, borderRadius: raio, paddingHorizontal: 14, alignItems: 'center', justifyContent: 'center' },
});
