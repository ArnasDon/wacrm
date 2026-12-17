type FetchPage<T> = (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>;

/**
 * PostgREST corta en `max_rows` (1000, supabase/config.toml) sin avisar:
 * devuelve 200 con la página recortada y ningún error. En una exportación
 * eso produce un archivo truncado que parece completo, así que toda
 * lectura de exportación tiene que pasar por aquí.
 *
 * La página siguiente no se pide hasta que se consume la anterior.
 */
export async function* pages<T>(fetchPage: FetchPage<T>, pageSize = 1000, from = 0): AsyncGenerator<T[]> {
  for (;;) {
    const { data, error } = await fetchPage(from, from + pageSize - 1);
    if (error) throw error;
    if (!data || data.length === 0) return;
    yield data;
    if (data.length < pageSize) return;
    from += pageSize;
  }
}

/** Todas las páginas juntas, para lo que cabe en memoria. */
export async function fetchAllPages<T>(fetchPage: FetchPage<T>, pageSize = 1000): Promise<T[]> {
  const result: T[] = [];
  for await (const page of pages(fetchPage, pageSize)) result.push(...page);
  return result;
}
