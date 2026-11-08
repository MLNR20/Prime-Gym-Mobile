import {
    collection,
    doc,
    getDocs,
    query,
    serverTimestamp,
    setDoc,
    Timestamp,
    where,
    type CollectionReference,
    type DocumentData,
    type QuerySnapshot,
} from 'firebase/firestore';
import { db } from '../firebase/firebaseConfig';

export type CloudSnapshot<T> = {
    /** Records that exist in the cloud. */
    live: T[];
    /** Records that were removed (see markRemoved). */
    removed: { id: string; date_updated: string }[];
    /**
     * Newest server time (ms since epoch) among the documents returned, or 0 if none carried one.
     * Passing it back to getChangedSince() later returns only what changed after this snapshot.
     */
    cursor: number;
};

/** Field stamped by the server on every write, so "what changed since X" does not depend on phone clocks. */
const SYNCED_AT = '_synced_at';

/**
 * One Firestore collection holding the records of one table. Records are never really deleted from
 * the cloud: a removal leaves a small "tombstone" document (`_removed: true`) so that other devices
 * learn about it the next time they sync, instead of mistaking the gap for a record they haven't
 * uploaded yet.
 */
export class FirestoreCollection<T extends { id: string; date_updated: string }> {
    private readonly ref: CollectionReference<DocumentData>;

    constructor(name: string) {
        this.ref = collection(db, name);
    }

    /** Every document in the collection (a full sync). */
    async getAll(): Promise<CloudSnapshot<T>> {
        return this.toSnapshot(await getDocs(this.ref));
    }

    /**
     * Only the documents written after `sinceMs` (server time). Documents written by app versions that
     * did not stamp the server time are not returned; the occasional full sync picks those up.
     */
    async getChangedSince(sinceMs: number): Promise<CloudSnapshot<T>> {
        const changed = query(this.ref, where(SYNCED_AT, '>', Timestamp.fromMillis(Math.max(0, sinceMs))));
        return this.toSnapshot(await getDocs(changed));
    }

    /** Writes the whole record under its own id (creating it, or replacing the cloud copy). */
    set(item: T): Promise<void> {
        const { id, ...data } = item;
        return setDoc(doc(this.ref, id), { ...data, [SYNCED_AT]: serverTimestamp() });
    }

    /** Replaces the record with a tombstone so every device eventually drops it. */
    markRemoved(id: string, dateUpdated: string): Promise<void> {
        return setDoc(doc(this.ref, id), { _removed: true, date_updated: dateUpdated, [SYNCED_AT]: serverTimestamp() });
    }

    private toSnapshot(snapshot: QuerySnapshot<DocumentData>): CloudSnapshot<T> {
        const result: CloudSnapshot<T> = { live: [], removed: [], cursor: 0 };
        for (const docSnapshot of snapshot.docs) {
            const { _removed, [SYNCED_AT]: syncedAt, ...data } = docSnapshot.data();
            // Null while a write made by this phone is still waiting for the server to stamp it.
            if (syncedAt instanceof Timestamp) result.cursor = Math.max(result.cursor, syncedAt.toMillis());
            if (_removed) {
                result.removed.push({ id: docSnapshot.id, date_updated: String(data.date_updated ?? '') });
            } else {
                result.live.push({ ...data, id: docSnapshot.id } as T);
            }
        }
        return result;
    }
}
