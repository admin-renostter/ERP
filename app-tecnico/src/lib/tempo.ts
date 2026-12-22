// Rótulo "Atualizado hoje às 14:32 (há 12 min)" para o técnico saber quão recente é a cópia guardada.
import { useEffect, useState } from 'react';

const FUSO = 'America/Sao_Paulo';

export function rotuloAtualizacao(iso: string | null, agora: number): { texto: string; velho: boolean } {
  if (!iso) return { texto: 'Ainda sem dados guardados.', velho: true };
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return { texto: '', velho: false };
  const min = Math.max(0, Math.round((agora - t) / 60000));
  const hora = new Date(t).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: FUSO });
  const dia = (n: number) => new Date(n).toLocaleDateString('pt-BR', { timeZone: FUSO });
  const quando = dia(t) === dia(agora) ? `hoje às ${hora}` : `${dia(t)} às ${hora}`;
  let atras: string;
  if (min < 1) atras = 'agora';
  else if (min < 60) atras = `há ${min} min`;
  else if (min < 1440) atras = `há ${Math.floor(min / 60)} h`;
  else atras = `há ${Math.floor(min / 1440)} dia(s)`;
  return { texto: `Atualizado ${quando} (${atras})`, velho: min >= 120 };
}

// relógio que se renova a cada minuto, para o "há X min" não ficar parado
export function useAgora(): number {
  const [agora, setAgora] = useState(Date.now());
  useEffect(() => {
    const id = setInterval(() => setAgora(Date.now()), 60_000);
    return () => clearInterval(id);
  }, []);
  return agora;
}
