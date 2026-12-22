import { Link, Stack } from 'expo-router';
import { FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';

import { Botao, Etiqueta, Faixa, formatarData, tomDoStatus } from '@/components/ui';
import { useAuth } from '@/lib/auth';
import { useCampo, type Chamado } from '@/lib/campo';
import { useRota } from '@/lib/rota';
import { rotuloAtualizacao, useAgora } from '@/lib/tempo';
import { espaco, raio, useTema } from '@/theme';

export default function MeusChamados() {
  const t = useTema();
  const { usuario, sair } = useAuth();
  const { chamados, geradoEm, fila, avisos, online, sincronizando, atualizando, atualizar, limparAvisos } = useCampo();
  const { ativa, pendentes } = useRota();

  // a lista é baixada sozinha ao entrar, ao voltar o sinal, ao reabrir o app e a cada 5 minutos (ver lib/campo.tsx)
  const agora = useAgora();
  const atualizacao = rotuloAtualizacao(geradoEm, agora);

  const cabecalho = (
    <View style={{ gap: espaco.p, marginBottom: espaco.m }}>
      <Text style={{ color: t.suave, fontSize: 14 }}>
        {usuario ? `Olá, ${usuario.name.split(' ')[0]}.` : ''} {atualizacao.texto}
      </Text>
      {!online ? (
        <Faixa
          tom="aviso"
          texto={`Sem internet: usando os ${chamados.length} chamado(s) guardados neste aparelho. Você pode comentar, anexar fotos e mudar o status; tudo sobe quando o sinal voltar.`}
        />
      ) : null}
      {!online && atualizacao.velho && geradoEm ? (
        <Faixa tom="aviso" texto="Esses dados têm mais de 2 horas e podem estar desatualizados. Confirme com o escritório se algo mudou." />
      ) : null}
      {ativa ? (
        <Faixa
          tom="ok"
          texto={
            ativa.fimEm
              ? `Rota encerrada: ${pendentes} ponto(s) aguardando envio.`
              : `Rota ativa${pendentes ? ` - ${pendentes} ponto(s) aguardando envio` : ''}. Para encerrar, abra o chamado e toque em "Cheguei ao cliente".`
          }
        />
      ) : null}
      <Link href="/rota-dia" asChild>
        <Pressable accessibilityRole="button" style={[s.leitor, { borderColor: t.primaria }]}>
          <Text style={{ color: t.primaria, fontWeight: '600', fontSize: 16 }}>Rota do dia</Text>
        </Pressable>
      </Link>
      <Link href="/leitor" asChild>
        <Pressable accessibilityRole="button" style={[s.leitor, { borderColor: t.primaria }]}>
          <Text style={{ color: t.primaria, fontWeight: '600', fontSize: 16 }}>Ler código de barras ou QR</Text>
        </Pressable>
      </Link>
      {usuario && (usuario.role === 'admin' || usuario.role === 'superadmin') ? (
        <Link href="/entrada" asChild>
          <Pressable accessibilityRole="button" style={[s.leitor, { borderColor: t.primaria }]}>
            <Text style={{ color: t.primaria, fontWeight: '600', fontSize: 16 }}>Entrada de estoque</Text>
          </Pressable>
        </Link>
      ) : null}
      {fila.length ? (
        <Faixa tom="aviso" texto={`${fila.length} ação(ões) aguardando envio${sincronizando ? ' — enviando…' : ''}.`} />
      ) : null}
      {avisos.slice(0, 3).map((a) => (
        <Faixa key={a.t} tom={a.erro ? 'erro' : 'ok'} texto={a.texto} />
      ))}
      {avisos.length ? <Botao titulo="Limpar avisos" variante="contorno" onPress={limparAvisos} /> : null}
    </View>
  );

  return (
    <View style={{ flex: 1, backgroundColor: t.fundo }}>
      <Stack.Screen
        options={{
          headerRight: () => (
            <Pressable onPress={sair} accessibilityRole="button" hitSlop={12}>
              <Text style={{ color: t.sobrePrimaria, fontWeight: '600' }}>Sair</Text>
            </Pressable>
          ),
        }}
      />
      <FlatList
        data={chamados}
        keyExtractor={(c) => c.id}
        contentContainerStyle={{ padding: espaco.g, gap: espaco.m }}
        ListHeaderComponent={cabecalho}
        ListEmptyComponent={<Text style={{ color: t.suave, textAlign: 'center', marginTop: 32 }}>Nenhum chamado aberto para você.</Text>}
        refreshControl={<RefreshControl refreshing={atualizando} onRefresh={atualizar} tintColor={t.primaria} />}
        renderItem={({ item }) => <Cartao c={item} />}
      />
    </View>
  );
}

function Cartao({ c }: { c: Chamado }) {
  const t = useTema();
  return (
    <Link href={{ pathname: '/chamado/[id]', params: { id: c.id } }} asChild>
      <Pressable accessibilityRole="button" style={[s.cartao, { backgroundColor: t.cartao, borderColor: t.borda }]}>
        <View style={s.linha}>
          <Text style={{ color: t.suave, fontSize: 13 }}>#{c.numero}</Text>
          <Etiqueta texto={c.status} tom={tomDoStatus(c.status)} />
        </View>
        <Text style={{ color: t.texto, fontSize: 16, fontWeight: '600' }} numberOfLines={2}>
          {c.titulo}
        </Text>
        <Text style={{ color: t.suave, fontSize: 14 }} numberOfLines={1}>
          {c.cliente}
          {c.endereco ? ` · ${c.endereco}` : ''}
        </Text>
        {c.prioridade ? <Text style={{ color: t.suave, fontSize: 13 }}>Prioridade: {c.prioridade}</Text> : null}
      </Pressable>
    </Link>
  );
}

const s = StyleSheet.create({
  cartao: { borderWidth: 1, borderRadius: raio, padding: 14, gap: 6 },
  leitor: { minHeight: 48, borderWidth: 1, borderRadius: raio, alignItems: 'center', justifyContent: 'center' },
  linha: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
});
