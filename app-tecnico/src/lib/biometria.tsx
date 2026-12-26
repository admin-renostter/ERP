// Destravar o app com digital ou rosto. Quem confere é o sistema do celular: o app só recebe "confirmado"
// ou "negado" e nunca guarda imagem do rosto nem da digital.
//
// Regras: o app trava ao abrir e ao voltar do segundo plano depois de 1 minuto; se a biometria falhar vale
// a senha do celular; e depois de 30 dias sem entrar com a senha do ERP, pede e-mail, senha e 2FA de novo.
// A trava cobre só a tela: a rota em andamento continua sendo registrada normalmente.
import * as LocalAuthentication from 'expo-local-authentication';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AppState, BackHandler, StyleSheet, Text, View } from 'react-native';

import { Botao, Faixa } from '@/components/ui';
import { useAuth } from '@/lib/auth';
import { K_BIO_ATIVA, K_BIO_DECIDIDO, K_LOGIN_EM } from '@/lib/dados-locais';
import { gravarJson, lerJson } from '@/lib/kv';
import { espaco, useTema } from '@/theme';

const TRAVAR_APOS_MS = 60_000;
const SENHA_VALE_DIAS = 30;
const DIA_MS = 86_400_000;

type Ctx = {
  pronta: boolean;
  suportada: boolean; // o celular tem digital ou rosto cadastrados
  ativa: boolean;
  decidido: boolean; // o técnico já respondeu ao convite (ativou ou disse "agora não")
  bloqueado: boolean;
  senhaVencida: boolean;
  destravar: () => Promise<boolean>;
  ativar: () => Promise<'ok' | 'sem-biometria' | 'cancelado'>;
  desativar: () => Promise<void>;
  dispensarConvite: () => Promise<void>;
};

const BiometriaContext = createContext<Ctx | null>(null);

export function BiometriaProvider({ children }: { children: ReactNode }) {
  const { usuario, carregando } = useAuth();
  const [prefsLidas, setPrefsLidas] = useState(false);
  const [suportada, setSuportada] = useState(false);
  const [ativa, setAtiva] = useState(false);
  const [decidido, setDecidido] = useState(false);
  const [bloqueadoNaTela, setBloqueado] = useState(false);
  const [senhaVencida, setSenhaVencida] = useState(false);
  const uid = usuario?.id ?? null;
  // sem sessão não há o que ler; com sessão, só fica pronta depois de ler as preferências do aparelho
  const pronta = !carregando && (!uid || prefsLidas);
  const bloqueado = !!uid && bloqueadoNaTela;
  const fundoDesde = useRef<number | null>(null);
  const autenticando = useRef(false);
  const ativaRef = useRef(false);

  const verificarSuporte = useCallback(async () => {
    try {
      const [hw, cadastrada] = await Promise.all([LocalAuthentication.hasHardwareAsync(), LocalAuthentication.isEnrolledAsync()]);
      setSuportada(hw && cadastrada);
    } catch {
      setSuportada(false);
    }
  }, []);

  // carrega a preferência guardada; ao abrir o app com a biometria ativa, já começa travado
  // (este provedor é recriado a cada troca de usuário, então o estado sempre começa limpo)
  useEffect(() => {
    if (carregando || !uid) return;
    let vivo = true;
    (async () => {
      const [a, d, loginEm] = await Promise.all([
        lerJson<boolean>(K_BIO_ATIVA, false),
        lerJson<boolean>(K_BIO_DECIDIDO, false),
        lerJson<number | null>(K_LOGIN_EM, null),
      ]);
      await verificarSuporte();
      if (!vivo) return;
      ativaRef.current = a;
      setAtiva(a);
      setDecidido(d);
      setBloqueado(a);
      setSenhaVencida(a && loginEm !== null && Date.now() - loginEm > SENHA_VALE_DIAS * DIA_MS);
      setPrefsLidas(true);
    })();
    return () => {
      vivo = false;
    };
  }, [uid, carregando, verificarSuporte]);

  // trava de novo quando o app volta do segundo plano depois de mais de 1 minuto
  useEffect(() => {
    const sub = AppState.addEventListener('change', (estado) => {
      if (autenticando.current) return; // o próprio aviso de digital/rosto mexe no estado do app
      if (estado === 'background') {
        fundoDesde.current = Date.now();
      } else if (estado === 'active') {
        if (ativaRef.current && fundoDesde.current && Date.now() - fundoDesde.current > TRAVAR_APOS_MS) setBloqueado(true);
        fundoDesde.current = null;
        void verificarSuporte();
      }
    });
    return () => sub.remove();
  }, [verificarSuporte]);

  const autenticar = useCallback(async (mensagem: string) => {
    autenticando.current = true;
    try {
      const r = await LocalAuthentication.authenticateAsync({
        promptMessage: mensagem,
        cancelLabel: 'Cancelar',
        fallbackLabel: 'Usar senha do celular',
      });
      return r.success;
    } catch {
      return false;
    } finally {
      setTimeout(() => {
        autenticando.current = false;
      }, 800);
    }
  }, []);

  const destravar = useCallback(async () => {
    if (senhaVencida) return false;
    const ok = await autenticar('Destravar o Renostter Técnico');
    if (ok) setBloqueado(false);
    return ok;
  }, [autenticar, senhaVencida]);

  const ativar = useCallback<Ctx['ativar']>(async () => {
    try {
      const [hw, cadastrada] = await Promise.all([LocalAuthentication.hasHardwareAsync(), LocalAuthentication.isEnrolledAsync()]);
      if (!hw || !cadastrada) {
        setSuportada(false);
        return 'sem-biometria';
      }
    } catch {
      return 'sem-biometria';
    }
    const ok = await autenticar('Confirme para abrir o app com digital ou rosto');
    if (!ok) return 'cancelado';
    await gravarJson(K_BIO_ATIVA, true);
    await gravarJson(K_BIO_DECIDIDO, true);
    ativaRef.current = true;
    setAtiva(true);
    setDecidido(true);
    setSuportada(true);
    return 'ok';
  }, [autenticar]);

  const desativar = useCallback(async () => {
    await gravarJson(K_BIO_ATIVA, false);
    ativaRef.current = false;
    setAtiva(false);
    setBloqueado(false);
  }, []);

  const dispensarConvite = useCallback(async () => {
    await gravarJson(K_BIO_DECIDIDO, true);
    setDecidido(true);
  }, []);

  const valor = useMemo(
    () => ({ pronta, suportada, ativa, decidido, bloqueado, senhaVencida, destravar, ativar, desativar, dispensarConvite }),
    [pronta, suportada, ativa, decidido, bloqueado, senhaVencida, destravar, ativar, desativar, dispensarConvite],
  );
  return <BiometriaContext.Provider value={valor}>{children}</BiometriaContext.Provider>;
}

export function useBiometria(): Ctx {
  const c = useContext(BiometriaContext);
  if (!c) throw new Error('useBiometria fora do BiometriaProvider');
  return c;
}

// Cobre a tela inteira enquanto o app está travado; fica por cima da navegação para não perder onde o técnico estava.
export function TelaBloqueio({ onSair }: { onSair: () => void }) {
  const t = useTema();
  const { destravar, senhaVencida } = useBiometria();
  const [falhou, setFalhou] = useState(false);
  const [tentando, setTentando] = useState(false);
  const pediu = useRef(false);

  const tentar = useCallback(async () => {
    setTentando(true);
    const ok = await destravar();
    setFalhou(!ok);
    setTentando(false);
  }, [destravar]);

  useEffect(() => {
    if (senhaVencida || pediu.current) return;
    pediu.current = true;
    void tentar();
  }, [senhaVencida, tentar]);

  // enquanto travado, o botão "voltar" do Android não deve abrir a tela de trás
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => true);
    return () => sub.remove();
  }, []);

  return (
    <View
      accessibilityViewIsModal
      style={[StyleSheet.absoluteFill, { backgroundColor: t.fundo, padding: espaco.gg, justifyContent: 'center', gap: espaco.g, zIndex: 100 }]}>
      <Text style={{ color: t.texto, fontSize: 24, fontWeight: '700' }}>Renostter Técnico</Text>
      {senhaVencida ? (
        <>
          <Faixa tom="aviso" texto="Faz mais de 30 dias que você entrou com a senha. Entre de novo com e-mail, senha e código de 2FA para continuar." />
          <Botao titulo="Entrar com a senha" onPress={onSair} />
        </>
      ) : (
        <>
          <Text style={{ color: t.suave, fontSize: 16 }}>Use sua digital ou seu rosto para abrir o app.</Text>
          {falhou ? <Faixa tom="erro" texto="Não foi possível confirmar. Tente de novo." /> : null}
          <Botao titulo="Destravar" onPress={tentar} carregando={tentando} />
          <Botao titulo="Sair da conta" variante="contorno" onPress={onSair} />
        </>
      )}
    </View>
  );
}
