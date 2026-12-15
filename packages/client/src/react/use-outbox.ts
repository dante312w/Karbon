import { useCallback, useEffect, useState } from 'react';
import { Outbox, type OutboxEntry, type OutboxOperation, type SendResult } from '../offline/outbox';
import { useKarbon } from './context';
import { useSession } from './session';

let shared: Outbox | null = null;

/**
 * Cola offline de la terminal: estado, reenvío automático al volver la red y descarte manual.
 * Cada entrada pertenece al mesero que la tomó: en un celular compartido, cada quien ve y
 * reenvía solo lo suyo (y lo hace con su propia sesión).
 */
export function useOutbox() {
  const { api, socket } = useKarbon();
  const userId = useSession()?.user.id ?? null;
  const [outbox] = useState(() => (shared ??= new Outbox()));
  const [entries, setEntries] = useState<OutboxEntry[]>([]);

  const refresh = useCallback(() => {
    void outbox.listFor(userId).then(setEntries);
  }, [outbox, userId]);

  const flush = useCallback(
    () => (userId ? outbox.flush(api, userId) : Promise.resolve()),
    [outbox, api, userId],
  );

  const send = useCallback(
    (operation: OutboxOperation): Promise<SendResult> => outbox.send(api, operation, userId),
    [outbox, api, userId],
  );

  useEffect(() => {
    refresh();
    const unsubscribe = outbox.subscribe(refresh);
    const retry = (): void => {
      void flush();
    };
    window.addEventListener('online', retry);
    socket.on('connect', retry);
    const timer = window.setInterval(retry, 15_000);
    return () => {
      unsubscribe();
      window.removeEventListener('online', retry);
      socket.off('connect', retry);
      window.clearInterval(timer);
    };
  }, [outbox, refresh, flush, socket]);

  return {
    outbox,
    send,
    entries,
    pending: entries.filter((entry) => !entry.failed),
    failed: entries.filter((entry) => entry.failed),
    flush,
    discard: (id: string) => outbox.remove(id),
  };
}
