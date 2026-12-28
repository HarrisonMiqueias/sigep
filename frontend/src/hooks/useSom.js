import { useEffect, useRef, useState } from 'react';
import {
  assinarEstadoSom, desbloquearAudio, definirMudo, obterEstadoSom, somAlerta, somFimTempo,
} from '../utils/som.js';

export function useSom() {
  const [estado, setEstado] = useState(obterEstadoSom());

  useEffect(() => {
    const atualizar = () => setEstado(obterEstadoSom());
    const cancelar = assinarEstadoSom(atualizar);
    atualizar();
    return cancelar;
  }, []);

  const alternar = async () => {
    if (!estado.desbloqueado) {
      await desbloquearAudio();
      if (estado.mudo) definirMudo(false);
      return;
    }
    definirMudo(!estado.mudo);
  };

  return { ...estado, alternar };
}

const ALERTAS_PADRAO = [60, 30];

/**
 * Dispara alerta sonoro nos limiares configurados e sinal de fim quando o
 * cronômetro zera. `id` identifica o cronômetro (discurso, aparte, votação).
 */
export function useAlertaTempo({ id, restanteMs, limiaresSeg = ALERTAS_PADRAO, ativo = true }) {
  const anterior = useRef(null);
  const disparados = useRef(new Set());
  const limiaresRef = useRef(limiaresSeg);
  limiaresRef.current = limiaresSeg;

  useEffect(() => {
    if (anterior.current?.id !== id) {
      anterior.current = { id, restante: null };
      disparados.current = new Set();
    }
  }, [id]);

  useEffect(() => {
    if (!ativo || !id || restanteMs == null) {
      if (anterior.current?.id === id) anterior.current = { id, restante: null };
      return;
    }
    const atual = Math.max(0, Number(restanteMs) || 0);
    const prev = anterior.current?.id === id ? anterior.current.restante : null;

    if (prev == null) {
      anterior.current = { id, restante: atual };
      return;
    }

    if (atual > prev + 500) {
      // Tempo somado/retomado: permite disparar novamente limiares à frente.
      for (const seg of [...disparados.current]) {
        if (atual > Number(seg) * 1000 + 500) disparados.current.delete(seg);
      }
    }

    if (atual > 0 && prev > 0) {
      for (const seg of limiaresRef.current || []) {
        const limiar = Number(seg) * 1000;
        if (!Number.isFinite(limiar) || limiar <= 0) continue;
        if (!disparados.current.has(seg) && prev > limiar && atual <= limiar) {
          disparados.current.add(seg);
          somAlerta();
        }
      }
    }

    if (atual <= 0 && prev > 0) {
      somFimTempo();
    }

    anterior.current = { id, restante: atual };
  }, [id, restanteMs, ativo]);
}
