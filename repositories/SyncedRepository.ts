import AsyncStorage from '@react-native-async-storage/async-storage';
import { nowInPhilippineTime } from '../utils/dateTime';
import type { FirestoreCollection } from './FirestoreCollection';
import type { Repository } from './Repository';
import type { SqliteRepository } from './SqliteRepository';

/**
 * Keeps this phone's SQLite table and a Firestore collection in step, in both directions.
 *
 * - SQLite is what the screens read, so the app is instant and works offline.
 * - Every change is saved to SQLite first, then sent to Firestore in the background.
 * - sync() compares both sides record by record and the newest `date_updated` wins:
 *     only in the cloud            -> copy it down      (a new record from another phone)
 *     newer in the cloud           -> overwrite locally (another phone edited it)
 *     newer (or only) locally      -> send it up        (edited or created while offline)
 *     removed (tombstone) in cloud -> delete it locally (another phone removed it)
 * - Removals leave a tombstone in the cloud; a removal made offline is remembered on the phone until
 *   it has been delivered, so it is never "un-removed" by the next sync.
 *
 * Two phones editing the same record at the same moment: the later edit replaces the whole record.
 *
 * To keep cloud reads small, most syncs are incremental: every cloud write is stamped with the server's
 * time, and the phone remembers the newest stamp it has seen, so the next sync downloads only documents
 * written after it (minus a small overlap). The phone also remembers which of its own records still need
 * to be sent ("dirty"), so it never has to read the whole cloud collection to find them. A full comparison
 * of everything still runs on the first sync and then once a week, as a safety net for documents written
 * by older app versions (which carry no server time) and for anything missed.
 */

const MIN_SYNC_GAP_MS = 15_000;
// Re-read this much before the remembered stamp, in case two writes were stamped slightly out of order.
const INCREMENTAL_OVERLAP_MS = 60_000;
const FULL_SYNC_EVERY_MS = 7 * 24 * 60 * 60 * 1000;

type Syncable = { id: string; date_updated: string };
type SyncState = { cursor: number; fullAt: number };

const registry: { sync(force: boolean): Promise<void> }[] = [];

/** Syncs every shared table. Called on launch, on returning to the app and on a timer (see useCloudSync). */
export async function syncAllRepositories(force = false): Promise<void> {
    await Promise.all(registry.map((repository) => repository.sync(force)));
}

// Unparseable timestamps count as "very old" so a good record always beats a broken one.
function time(isoTimestamp: string): number {
    const parsed = Date.parse(isoTimestamp);
    return Number.isNaN(parsed) ? 0 : parsed;
}

export class SyncedRepository<T extends Syncable, TNew extends Record<string, unknown> & { date_updated: string }>
    implements Repository<T, TNew>
{
    private running: Promise<void> | null = null;
    private lastSync = 0;
    private pendingQueue: Promise<unknown> = Promise.resolve();
    // Latest upload started per record, so an older upload finishing late can't mark a newer edit as delivered.
    private readonly latestPush = new Map<string, number>();
    private pushCounter = 0;

    constructor(
        private readonly local: SqliteRepository<T, TNew>,
        private readonly cloud: FirestoreCollection<T>,
        private readonly name: string
    ) {
        registry.push(this);
    }

    subscribe(onData: (items: T[]) => void, onError: (error: Error) => void): () => void {
        // Screens show the local data straight away; anything new from the cloud arrives as a second update.
        this.sync(false);
        return this.local.subscribe(onData, onError);
    }

    getAll(): Promise<T[]> {
        return this.local.getAll();
    }

    async add(item: TNew): Promise<T> {
        const record = await this.local.add(item);
        this.push(record);
        return record;
    }

    async update(id: string, changes: Partial<TNew>): Promise<void> {
        // The timestamp is what decides who wins a sync, so every edit must move it forward.
        await this.local.update(id, { date_updated: nowInPhilippineTime(), ...changes } as Partial<TNew>);
        const record = await this.local.getById(id);
        if (record) this.push(record);
    }

    async remove(id: string): Promise<void> {
        const stamp = nowInPhilippineTime();
        await this.updateIds(this.removedKey, (ids) => ids.add(id));
        await this.updateIds(this.dirtyKey, (ids) => ids.delete(id));
        await this.local.remove(id);
        this.cloud
            .markRemoved(id, stamp)
            .then(() => this.updateIds(this.removedKey, (ids) => ids.delete(id)))
            .catch((error) => console.warn(`[sync:${this.name}] removal will be retried`, error));
    }

    /** Runs one two-way sync. Skipped if one is running, or (unless forced) if one just finished. */
    sync(force = false): Promise<void> {
        if (this.running) return this.running;
        if (!force && Date.now() - this.lastSync < MIN_SYNC_GAP_MS) return Promise.resolve();
        this.running = this.reconcile()
            .catch((error) => console.warn(`[sync:${this.name}] skipped`, error))
            .finally(() => {
                this.running = null;
                this.lastSync = Date.now();
            });
        return this.running;
    }

    private push(record: T) {
        // Best effort: the record stays "dirty" until the cloud confirms it, so if this fails (offline)
        // the next sync sends it.
        const version = ++this.pushCounter;
        this.latestPush.set(record.id, version);
        this.updateIds(this.dirtyKey, (ids) => ids.add(record.id))
            .then(() => this.cloud.set(record))
            .then(() => {
                if (this.latestPush.get(record.id) !== version) return;
                this.latestPush.delete(record.id);
                return this.updateIds(this.dirtyKey, (ids) => ids.delete(record.id));
            })
            .catch((error) => console.warn(`[sync:${this.name}] will retry`, error));
    }

    private async reconcile(): Promise<void> {
        // 1. Deliver removals that couldn't be sent earlier (throws when offline, which ends the sync).
        const stamp = nowInPhilippineTime();
        for (const id of await this.loadIds(this.removedKey)) {
            await this.cloud.markRemoved(id, stamp);
            await this.updateIds(this.removedKey, (ids) => ids.delete(id));
        }

        // 2. Compare and apply: everything on the first sync and once a week, otherwise only what changed.
        const state = await this.loadState();
        if (!state || Date.now() - state.fullAt > FULL_SYNC_EVERY_MS) await this.fullSync();
        else await this.incrementalSync(state);
    }

    private async fullSync(): Promise<void> {
        const dirty = await this.loadIds(this.dirtyKey);
        const cloud = await this.cloud.getAll();
        // The local read comes after the network call so it is as fresh as possible.
        const local = await this.local.getAll();
        // A record removed on this phone while the comparison was under way must not be copied back down.
        const removing = new Set(await this.loadIds(this.removedKey));
        const localById = new Map(local.map((item) => [item.id, item]));
        const cloudIds = new Set(cloud.live.map((item) => item.id));
        const removedIds = new Set(cloud.removed.map((item) => item.id));

        const toPull: T[] = [];
        const toPush: T[] = [];
        for (const theirs of cloud.live) {
            if (removing.has(theirs.id)) continue;
            const mine = localById.get(theirs.id);
            if (!mine || time(theirs.date_updated) > time(mine.date_updated)) toPull.push(theirs);
            else if (time(mine.date_updated) > time(theirs.date_updated)) toPush.push(mine);
        }
        for (const mine of local) {
            if (!cloudIds.has(mine.id) && !removedIds.has(mine.id)) toPush.push(mine);
        }
        const toDelete = [...removedIds].filter((id) => localById.has(id));

        await this.apply(toPull, toDelete, toPush);
        await this.saveState({ cursor: cloud.cursor, fullAt: Date.now() });
        await this.updateIds(this.dirtyKey, (ids) => dirty.forEach((id) => ids.delete(id)));
    }

    private async incrementalSync(state: SyncState): Promise<void> {
        const dirty = await this.loadIds(this.dirtyKey);
        const changes = await this.cloud.getChangedSince(state.cursor - INCREMENTAL_OVERLAP_MS);
        const removing = new Set(await this.loadIds(this.removedKey));
        const liveById = new Map(changes.live.map((item) => [item.id, item]));
        const removedIds = new Set(changes.removed.map((item) => item.id));

        // Only the records this sync is about are read from SQLite.
        const wanted = [...new Set([...liveById.keys(), ...removedIds, ...dirty])];
        const localById = new Map((await this.local.getByIds(wanted)).map((item) => [item.id, item]));

        const toPull: T[] = [];
        const toPush = new Map<string, T>();
        for (const theirs of changes.live) {
            if (removing.has(theirs.id)) continue;
            const mine = localById.get(theirs.id);
            if (!mine || time(theirs.date_updated) > time(mine.date_updated)) toPull.push(theirs);
            else if (time(mine.date_updated) > time(theirs.date_updated)) toPush.set(mine.id, mine);
        }
        for (const id of dirty) {
            const mine = localById.get(id);
            if (!mine || removedIds.has(id)) continue;
            const theirs = liveById.get(id);
            if (theirs && time(theirs.date_updated) >= time(mine.date_updated)) continue;
            toPush.set(id, mine);
        }
        const toDelete = [...removedIds].filter((id) => localById.has(id));

        await this.apply(toPull, toDelete, [...toPush.values()]);
        await this.saveState({ cursor: Math.max(state.cursor, changes.cursor), fullAt: state.fullAt });
        await this.updateIds(this.dirtyKey, (ids) => dirty.forEach((id) => ids.delete(id)));
    }

    private async apply(toPull: T[], toDelete: string[], toPush: T[]): Promise<void> {
        await this.local.upsertMany(toPull);
        await this.local.removeMany(toDelete);
        await Promise.all(toPush.map((record) => this.cloud.set(record)));
    }

    private get removedKey() {
        return `sync-removed:${this.name}`;
    }

    private get dirtyKey() {
        return `sync-dirty:${this.name}`;
    }

    private get stateKey() {
        return `sync-state:${this.name}`;
    }

    private async loadState(): Promise<SyncState | null> {
        try {
            const saved = JSON.parse((await AsyncStorage.getItem(this.stateKey)) ?? 'null');
            if (saved && Number.isFinite(saved.cursor) && Number.isFinite(saved.fullAt)) return saved;
        } catch {
            // Unreadable: fall through to a full sync.
        }
        return null;
    }

    private async saveState(state: SyncState): Promise<void> {
        try {
            await AsyncStorage.setItem(this.stateKey, JSON.stringify(state));
        } catch {
            // Storage unavailable: the next sync simply does a full comparison again.
        }
    }

    private async loadIds(key: string): Promise<string[]> {
        try {
            return JSON.parse((await AsyncStorage.getItem(key)) ?? '[]');
        } catch {
            return [];
        }
    }

    // Changes to a remembered list of ids run one at a time so two quick changes can't overwrite each other.
    private updateIds(key: string, change: (ids: Set<string>) => void): Promise<void> {
        const next = this.pendingQueue.then(async () => {
            const ids = new Set(await this.loadIds(key));
            change(ids);
            try {
                await AsyncStorage.setItem(key, JSON.stringify([...ids]));
            } catch {
                // Storage unavailable: worst case a removal made while offline is restored by the next full sync.
            }
        });
        this.pendingQueue = next.catch(() => undefined);
        return next;
    }
}
