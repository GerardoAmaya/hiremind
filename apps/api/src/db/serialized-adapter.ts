import { PrismaPg } from '@prisma/adapter-pg';

type PgAdapter = Awaited<ReturnType<PrismaPg['connect']>>;
type PgTransaction = Awaited<ReturnType<PgAdapter['startTransaction']>>;
type Queryable = Pick<PgTransaction, 'queryRaw' | 'executeRaw'>;

/**
 * Pone en fila las consultas de UNA transacción: cada una espera a que termine la anterior.
 *
 * Por qué: una transacción interactiva usa una sola conexión de pg. El intérprete de consultas de
 * Prisma 7 resuelve las relaciones hermanas de un `select`/`include` (p. ej. `job` y `candidate`)
 * con `Promise.all`, así que llama a `client.query()` mientras otra consulta sigue en curso. pg 8
 * lo encola por dentro, pero lo marca como obsoleto y pg 9 lo elimina. Serializar aquí, antes de
 * llegar a pg, mantiene el mismo orden de ejecución sin depender de esa cola interna.
 */
export function serializeQueries<T extends Queryable>(tx: T): T {
  let tail: Promise<unknown> = Promise.resolve();
  const enqueue = <R>(run: () => Promise<R>): Promise<R> => {
    const next = tail.then(run);
    // Un fallo no corta la fila: la siguiente consulta corre igual (y recibe su propio error de pg).
    tail = next.catch(() => undefined);
    return next;
  };
  const queryRaw = tx.queryRaw.bind(tx);
  const executeRaw = tx.executeRaw.bind(tx);
  // Se reemplazan en la instancia: los savepoints (this.executeRaw) también pasan por la fila.
  tx.queryRaw = (query) => enqueue(() => queryRaw(query));
  tx.executeRaw = (query) => enqueue(() => executeRaw(query));
  return tx;
}

/** Adaptador pg de Prisma cuyas transacciones ejecutan sus consultas de una en una. */
export class SerializedTxPrismaPg extends PrismaPg {
  override async connect(): Promise<PgAdapter> {
    const adapter = await super.connect();
    const startTransaction = adapter.startTransaction.bind(adapter);
    adapter.startTransaction = async (isolationLevel) =>
      serializeQueries(await startTransaction(isolationLevel));
    return adapter;
  }
}
