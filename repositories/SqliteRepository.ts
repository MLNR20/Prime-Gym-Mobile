import type { SQLiteDatabase, SQLiteStatement } from 'expo-sqlite';
import { generateId } from '../utils/generateId';
import type { Repository } from './Repository';

// Ids bound per statement; well under SQLite's bound-variable limit.
const ID_CHUNK_SIZE = 500;

/**
 * Generic Repository<T> backed by a single SQLite table. expo-sqlite has no live-query
 * mechanism, so `subscribe` is approximated by re-running getAll() after every local write and
 * pushing the result to listeners (cloud sync changes go through the same listeners).
 */
export class SqliteRepository<T extends { id: string }, TNew extends Record<string, unknown>>
    implements Repository<T, TNew>
{
    private listeners = new Set<() => void>();
    // expo-sqlite's native module crashes ("NativeDatabase.prepareAsync ... NullPointerException")
    // when two statements run concurrently on the same connection. Screens mount in parallel (tab
    // navigators keep every tab alive) and each subscribes on first render, so every call is
    // funneled through this queue to run one statement at a time on the shared connection.
    // The queue is shared by every repository (they all use the one connection), which also keeps a
    // transaction from picking up statements issued by another table's repository.
    private static queue: Promise<unknown> = Promise.resolve();
    // The table's columns never change after startup migrations, so they are read once.
    private knownColumns: Promise<Set<string>> | null = null;

    constructor(
        private readonly dbPromise: Promise<SQLiteDatabase>,
        private readonly table: string,
        private readonly fromRow: (row: Record<string, unknown>) => T,
        private readonly orderBy: string = 'id'
    ) {}

    /** SQLite has no boolean column type, so booleans are bound as 0/1. */
    private toBindValue(value: unknown): string | number | null {
        if (typeof value === 'boolean') return value ? 1 : 0;
        return value as string | number | null;
    }

    private runExclusive<R>(task: (db: SQLiteDatabase) => Promise<R>): Promise<R> {
        const result = SqliteRepository.queue.then(() => this.dbPromise.then(task));
        SqliteRepository.queue = result.catch(() => undefined);
        return result;
    }

    private getKnownColumns(db: SQLiteDatabase): Promise<Set<string>> {
        if (!this.knownColumns) {
            this.knownColumns = db
                .getAllAsync<{ name: string }>(`PRAGMA table_info(${this.table})`)
                .then((columns) => new Set(columns.map((column) => column.name)))
                .catch((error) => {
                    this.knownColumns = null;
                    throw error;
                });
        }
        return this.knownColumns;
    }

    async getAll(): Promise<T[]> {
        const rows = await this.runExclusive((db) =>
            db.getAllAsync<Record<string, unknown>>(`SELECT * FROM ${this.table} ORDER BY ${this.orderBy}`)
        );
        return rows.map(this.fromRow);
    }

    subscribe(onData: (items: T[]) => void, onError: (error: Error) => void): () => void {
        let cancelled = false;
        const notify = () => {
            this.getAll()
                .then((items) => {
                    if (!cancelled) onData(items);
                })
                .catch(onError);
        };
        this.listeners.add(notify);
        notify();
        return () => {
            cancelled = true;
            this.listeners.delete(notify);
        };
    }

    async add(item: TNew): Promise<T> {
        const id = generateId();
        const columns = Object.keys(item);
        const placeholders = columns.map(() => '?').join(', ');
        await this.runExclusive((db) =>
            db.runAsync(
                `INSERT INTO ${this.table} (id, ${columns.join(', ')}) VALUES (?, ${placeholders})`,
                id,
                ...columns.map((column) => this.toBindValue(item[column]))
            )
        );
        this.notifyAll();
        return this.fromRow({ id, ...item });
    }

    async update(id: string, changes: Partial<TNew>): Promise<void> {
        const columns = Object.keys(changes);
        if (columns.length === 0) return;
        const assignments = columns.map((column) => `${column} = ?`).join(', ');
        await this.runExclusive((db) =>
            db.runAsync(
                `UPDATE ${this.table} SET ${assignments} WHERE id = ?`,
                ...columns.map((column) => this.toBindValue(changes[column])),
                id
            )
        );
        this.notifyAll();
    }

    async remove(id: string): Promise<void> {
        await this.runExclusive((db) => db.runAsync(`DELETE FROM ${this.table} WHERE id = ?`, id));
        this.notifyAll();
    }

    async getById(id: string): Promise<T | null> {
        const row = await this.runExclusive((db) =>
            db.getFirstAsync<Record<string, unknown>>(`SELECT * FROM ${this.table} WHERE id = ?`, id)
        );
        return row ? this.fromRow(row) : null;
    }

    /** Reads several rows by id (in chunks, to stay under SQLite's bound-variable limit). */
    async getByIds(ids: string[]): Promise<T[]> {
        if (ids.length === 0) return [];
        const rows = await this.runExclusive(async (db) => {
            const found: Record<string, unknown>[] = [];
            for (let start = 0; start < ids.length; start += ID_CHUNK_SIZE) {
                const chunk = ids.slice(start, start + ID_CHUNK_SIZE);
                const placeholders = chunk.map(() => '?').join(', ');
                found.push(
                    ...(await db.getAllAsync<Record<string, unknown>>(
                        `SELECT * FROM ${this.table} WHERE id IN (${placeholders})`,
                        ...chunk
                    ))
                );
            }
            return found;
        });
        return rows.map(this.fromRow);
    }

    /**
     * Inserts each item under its own id, replacing the row if that id already exists. Used by cloud
     * sync to bring in records that are new or newer in the cloud; listeners hear about it once.
     * Everything runs in one transaction with a prepared statement reused per set of columns, so a
     * large first sync is one disk commit instead of one per row.
     */
    async upsertMany(items: T[]): Promise<void> {
        if (items.length === 0) return;
        await this.runExclusive(async (db) => {
            // Cloud documents written by older versions may carry fields this table no longer has.
            const known = await this.getKnownColumns(db);
            await db.withTransactionAsync(async () => {
                const statements = new Map<string, SQLiteStatement>();
                try {
                    for (const item of items) {
                        const columns = Object.keys(item).filter((column) => column !== 'id' && known.has(column));
                        const key = columns.join(', ');
                        let statement = statements.get(key);
                        if (!statement) {
                            const placeholders = columns.map(() => '?').join(', ');
                            statement = await db.prepareAsync(
                                `INSERT OR REPLACE INTO ${this.table} (id, ${key}) VALUES (?, ${placeholders})`
                            );
                            statements.set(key, statement);
                        }
                        await statement.executeAsync(
                            item.id,
                            ...columns.map((column) => this.toBindValue((item as Record<string, unknown>)[column]))
                        );
                    }
                } finally {
                    await Promise.all([...statements.values()].map((statement) => statement.finalizeAsync()));
                }
            });
        });
        this.notifyAll();
    }

    /** Deletes several rows at once (cloud sync applying removals made on another device). */
    async removeMany(ids: string[]): Promise<void> {
        if (ids.length === 0) return;
        await this.runExclusive((db) =>
            db.withTransactionAsync(async () => {
                for (let start = 0; start < ids.length; start += ID_CHUNK_SIZE) {
                    const chunk = ids.slice(start, start + ID_CHUNK_SIZE);
                    const placeholders = chunk.map(() => '?').join(', ');
                    await db.runAsync(`DELETE FROM ${this.table} WHERE id IN (${placeholders})`, ...chunk);
                }
            })
        );
        this.notifyAll();
    }

    private notifyAll() {
        this.listeners.forEach((listener) => listener());
    }
}
