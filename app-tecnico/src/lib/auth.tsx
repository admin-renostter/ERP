// Sessão do técnico: entra com e-mail e senha (e código 2FA quando o usuário tem), guarda os tokens no cofre
// do aparelho e mantém o usuário mesmo sem internet.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';

import { PAPEIS_PERMITIDOS } from '@/config';
import { ApiError, api, aoSessaoExpirar, tokens } from '@/lib/api';
import { K_LOGIN_EM, limparDadosLocais } from '@/lib/dados-locais';
import { apagar, gravarJson, lerJson } from '@/lib/kv';

export type Usuario = { id: string; name: string; email: string; role: string; tenantId?: string };

export type ResultadoLogin =
  | { ok: true }
  | { ok: false; precisaCodigo?: boolean; trocarSenha?: boolean; erro?: string };

type Ctx = {
  usuario: Usuario | null;
  carregando: boolean;
  entrar: (email: string, senha: string, codigo?: string) => Promise<ResultadoLogin>;
  sair: () => Promise<void>;
};

const AuthContext = createContext<Ctx | null>(null);
const K_USUARIO = 'usuario';

export function AuthProvider({ children }: { children: ReactNode }) {
  const [usuario, setUsuario] = useState<Usuario | null>(null);
  const [carregando, setCarregando] = useState(true);

  const usuarioRef = useRef<Usuario | null>(null);
  useEffect(() => {
    usuarioRef.current = usuario;
  }, [usuario]);

  // sair de verdade: apaga a sessão e tudo que ficou no aparelho (chamados, fila, trajeto e biometria)
  const limpar = useCallback(async () => {
    await tokens.limpar();
    await limparDadosLocais(usuarioRef.current?.id);
    await apagar(K_USUARIO);
    setUsuario(null);
  }, []);

  useEffect(() => {
    aoSessaoExpirar(() => {
      void apagar(K_USUARIO);
      setUsuario(null);
    });
    (async () => {
      const [u, t] = await Promise.all([lerJson<Usuario | null>(K_USUARIO, null), tokens.refresh()]);
      if (u && t) setUsuario(u);
      setCarregando(false);
    })();
    return () => aoSessaoExpirar(null);
  }, []);

  const entrar = useCallback<Ctx['entrar']>(async (email, senha, codigo) => {
    try {
      const r = await api<any>('/api/auth/login', {
        metodo: 'POST',
        autenticado: false,
        corpo: {
          email: email.trim(),
          password: senha,
          ...(codigo ? { totp: codigo.replace(/\s+/g, '') } : {}),
          deviceToken: (await tokens.device()) || undefined,
        },
      });
      if (r.mustChangePassword) {
        return { ok: false, trocarSenha: true, erro: 'Primeiro acesso: crie sua senha pelo site do ERP e volte aqui.' };
      }
      if (!r.accessToken || !r.user) return { ok: false, erro: 'Resposta inesperada do servidor.' };
      if (!PAPEIS_PERMITIDOS.includes(r.user.role)) {
        return { ok: false, erro: 'Este aplicativo é para técnicos. Use o ERP no navegador.' };
      }
      await tokens.guardar(r.accessToken, r.refreshToken, r.deviceToken);
      const u: Usuario = { id: r.user.id, name: r.user.name, email: r.user.email, role: r.user.role, tenantId: r.user.tenantId };
      await gravarJson(K_LOGIN_EM, Date.now());
      await gravarJson(K_USUARIO, u);
      setUsuario(u);
      return { ok: true };
    } catch (e) {
      if (e instanceof ApiError) {
        if (e.code === 'TOTP_REQUIRED') return { ok: false, precisaCodigo: true };
        if (e.code === 'INVALID_2FA') return { ok: false, precisaCodigo: true, erro: 'Código inválido. Confira o aplicativo autenticador.' };
        if (e.status === 401) return { ok: false, erro: 'E-mail ou senha incorretos.' };
        if (e.status === 429) return { ok: false, erro: e.message };
        if (e.semRede) return { ok: false, erro: 'Sem internet. O primeiro login precisa de conexão.' };
        return { ok: false, erro: e.message };
      }
      return { ok: false, erro: 'Não foi possível entrar. Tente de novo.' };
    }
  }, []);

  const sair = useCallback(async () => {
    try {
      await api('/api/auth/logout', { metodo: 'POST' });
    } catch {
      /* sair vale mesmo sem rede */
    }
    await limpar();
  }, [limpar]);

  const valor = useMemo(() => ({ usuario, carregando, entrar, sair }), [usuario, carregando, entrar, sair]);
  return <AuthContext.Provider value={valor}>{children}</AuthContext.Provider>;
}

export function useAuth(): Ctx {
  const c = useContext(AuthContext);
  if (!c) throw new Error('useAuth fora do AuthProvider');
  return c;
}
