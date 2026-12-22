// Endereço da API do ERP. Troque com EXPO_PUBLIC_API_URL no arquivo .env (reinicie o servidor do Expo depois).
export const API_URL = (process.env.EXPO_PUBLIC_API_URL || 'https://erp.renostter.com').replace(/\/+$/, '');

// Quem pode usar o app. O servidor também confere o perfil em cada chamada.
export const PAPEIS_PERMITIDOS = ['tech', 'tecnico', 'admin', 'superadmin'];

export const STATUS_TECNICO = ['Em Andamento', 'Aguardando Peça', 'Resolvido'] as const;
