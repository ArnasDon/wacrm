export type FakeRow = Record<string, unknown>;

export interface FakeSupabaseState {
  userId: string | null;
  tables: Record<string, FakeRow[]>;
  objects: Record<string, string[]>;
  queries: { table: string; filters: string[] }[];
  failTable?: string;
}

type Predicate = (row: FakeRow) => boolean;

function compareIds(a: FakeRow, b: FakeRow): number {
  return String(a.id).localeCompare(String(b.id));
}

class FakeQuery implements PromiseLike<{ data: FakeRow[] | null; error: { message: string; code: string } | null }> {
  private readonly predicates: Predicate[] = [];
  private readonly filters: string[] = [];
  private max = Number.POSITIVE_INFINITY;

  constructor(
    private readonly state: FakeSupabaseState,
    private readonly table: string,
  ) {
    state.queries.push({ table, filters: this.filters });
  }

  select(): this {
    return this;
  }

  eq(column: string, value: unknown): this {
    this.filters.push(`${column}=${String(value)}`);
    this.predicates.push((row) => row[column] === value);
    return this;
  }

  in(column: string, values: readonly unknown[]): this {
    this.filters.push(`${column} in ${values.length}`);
    this.predicates.push((row) => values.includes(row[column]));
    return this;
  }

  gt(column: string, value: string): this {
    this.predicates.push((row) => String(row[column]) > value);
    return this;
  }

  order(): this {
    return this;
  }

  limit(count: number): this {
    this.max = count;
    return this;
  }

  private rows(): FakeRow[] {
    return (this.state.tables[this.table] ?? [])
      .filter((row) => this.predicates.every((matches) => matches(row)))
      .sort(compareIds)
      .slice(0, this.max);
  }

  async maybeSingle() {
    return { data: this.rows()[0] ?? null, error: null };
  }

  then<TResult1, TResult2 = never>(
    onfulfilled?: ((value: { data: FakeRow[] | null; error: { message: string; code: string } | null }) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
  ): PromiseLike<TResult1 | TResult2> {
    const result =
      this.state.failTable === this.table
        ? { data: null, error: { message: "boom", code: "XX000" } }
        : { data: this.rows(), error: null };
    return Promise.resolve(result).then(onfulfilled, onrejected);
  }
}

function fakeStorage(state: FakeSupabaseState) {
  return {
    from(bucket: string) {
      const paths = () => state.objects[bucket] ?? [];
      return {
        async list(folder: string, options: { limit: number; offset: number }) {
          const prefix = `${folder}/`;
          const names = new Map<string, boolean>();
          for (const path of paths()) {
            if (!path.startsWith(prefix)) continue;
            const rest = path.slice(prefix.length);
            const [head, ...tail] = rest.split("/");
            names.set(head, tail.length > 0 || names.get(head) === true);
          }
          const entries = [...names.entries()]
            .sort(([a], [b]) => a.localeCompare(b))
            .slice(options.offset, options.offset + options.limit)
            .map(([name, isFolder]) => ({ name, id: isFolder ? null : `obj-${name}` }));
          return { data: entries, error: null };
        },
        async remove(removed: string[]) {
          state.objects[bucket] = paths().filter((path) => !removed.includes(path));
          return { data: removed, error: null };
        },
      };
    },
  };
}

export function createFakeSupabase(state: FakeSupabaseState) {
  return {
    auth: {
      async getUser() {
        return state.userId
          ? { data: { user: { id: state.userId } }, error: null }
          : { data: { user: null }, error: { message: "no session" } };
      },
    },
    from(table: string) {
      return new FakeQuery(state, table);
    },
    storage: fakeStorage(state),
  };
}

export function emptyFakeState(): FakeSupabaseState {
  return { userId: null, tables: {}, objects: {}, queries: [] };
}
