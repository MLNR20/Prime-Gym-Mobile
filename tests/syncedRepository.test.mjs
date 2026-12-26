import assert from 'node:assert/strict';
import { beforeEach, describe, mock, test } from 'node:test';
import storage from './fakes/asyncStorage.mjs';
import { server, setDoc, doc, collection } from './fakes/firestore.mjs';

const { SyncedRepository } = await import('../repositories/SyncedRepository.ts');
const { FirestoreCollection } = await import('../repositories/FirestoreCollection.ts');

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const at = (time) => `2026-01-01T${time}:00+08:00`;
const member = (id, name, time) => ({ id, name, date_updated: at(time) });

/** The SQLite table on one phone. */
class LocalTable {
    rows = new Map();
    async add(item) {
        const record = { id: item.id ?? `id-${this.rows.size + 1}`, ...item };
        this.rows.set(record.id, record);
        return record;
    }
    async update(id, changes) {
        this.rows.set(id, { ...this.rows.get(id), ...changes });
    }
    async remove(id) {
        this.rows.delete(id);
    }
    async getById(id) {
        return this.rows.get(id) ?? null;
    }
    async getByIds(ids) {
        return ids.flatMap((id) => this.rows.get(id) ?? []);
    }
    async getAll() {
        return [...this.rows.values()];
    }
    async upsertMany(items) {
        for (const item of items) this.rows.set(item.id, item);
    }
    async removeMany(ids) {
        for (const id of ids) this.rows.delete(id);
    }
}

let phoneCount = 0;

/**
 * A phone with its own local table, using the real FirestoreCollection against the fake server.
 * Going offline makes its cloud calls fail.
 */
function phone() {
    const local = new LocalTable();
    const real = new FirestoreCollection('members');
    const network = { online: true };
    const cloud = {};
    for (const method of ['getAll', 'getChangedSince', 'set', 'markRemoved']) {
        cloud[method] = async (...args) => {
            if (!network.online) throw new Error('offline');
            return real[method](...args);
        };
    }
    const name = `phone-${++phoneCount}`;
    const repository = new SyncedRepository(local, cloud, name);
    return {
        name,
        local,
        cloud,
        network,
        repository,
        sync: () => repository.sync(true),
        names: () => [...local.rows.values()].map((row) => row.name).sort(),
    };
}

/** Lets background uploads finish. */
async function settle() {
    for (let i = 0; i < 20; i++) await new Promise((resolve) => setImmediate(resolve));
}

const cloudDoc = (id) => server.docs('members').get(id);
const moveClock = (ms) => mock.timers.tick(ms);

beforeEach(async () => {
    server.reset();
    await storage.clear();
    mock.timers.reset();
    mock.timers.enable({ apis: ['Date'], now: Date.parse(at('12:00')) });
    mock.method(console, 'warn', () => {});
});

describe('two-way sync', () => {
    test('copies a record that only exists in the cloud down to the phone', async () => {
        await setDoc(doc(collection(null, 'members'), 'a'), { name: 'Ana', date_updated: at('09:00') });
        const one = phone();
        await one.sync();
        assert.deepEqual(one.names(), ['Ana']);
    });

    test('uploads a record that only exists on the phone', async () => {
        const one = phone();
        await one.local.add(member('a', 'Ana', '09:00'));
        await one.sync();
        assert.equal(cloudDoc('a').name, 'Ana');
    });

    test('keeps the newer cloud copy', async () => {
        await setDoc(doc(collection(null, 'members'), 'a'), { name: 'Cloud', date_updated: at('10:00') });
        const one = phone();
        await one.local.add(member('a', 'Phone', '09:00'));
        await one.sync();
        assert.deepEqual(one.names(), ['Cloud']);
        assert.equal(cloudDoc('a').name, 'Cloud');
    });

    test('keeps the newer phone copy', async () => {
        await setDoc(doc(collection(null, 'members'), 'a'), { name: 'Cloud', date_updated: at('09:00') });
        const one = phone();
        await one.local.add(member('a', 'Phone', '10:00'));
        await one.sync();
        assert.deepEqual(one.names(), ['Phone']);
        assert.equal(cloudDoc('a').name, 'Phone');
    });

    test('carries a new record from one phone to another', async () => {
        const [one, two] = [phone(), phone()];
        await one.repository.add(member('a', 'Ana', '09:00'));
        await settle();
        await two.sync();
        assert.deepEqual(two.names(), ['Ana']);
    });
});

describe('working offline', () => {
    test('saves an edit locally and sends it once back online', async () => {
        const one = phone();
        await one.repository.add(member('a', 'Ana', '09:00'));
        await settle();
        await one.sync();

        one.network.online = false;
        await one.repository.update('a', { name: 'Ana Maria', date_updated: at('10:00') });
        await settle();
        await one.sync();
        assert.deepEqual(one.names(), ['Ana Maria']);
        assert.equal(cloudDoc('a').name, 'Ana');

        one.network.online = true;
        await one.sync();
        assert.equal(cloudDoc('a').name, 'Ana Maria');
    });

    test('delivers an offline removal later and does not restore the record', async () => {
        const [one, two] = [phone(), phone()];
        await one.repository.add(member('a', 'Ana', '09:00'));
        await settle();
        await one.sync();
        await two.sync();

        one.network.online = false;
        await one.repository.remove('a');
        await settle();
        await one.sync();

        one.network.online = true;
        await one.sync();
        await two.sync();
        assert.equal(cloudDoc('a')._removed, true);
        assert.deepEqual(one.names(), []);
        assert.deepEqual(two.names(), []);
    });

    test('lets a removal win over an edit made offline on another phone', async () => {
        const [one, two] = [phone(), phone()];
        await one.repository.add(member('a', 'Ana', '09:00'));
        await settle();
        await one.sync();
        await two.sync();

        two.network.online = false;
        await two.repository.update('a', { name: 'Edited', date_updated: at('23:00') });
        await one.repository.remove('a');
        await settle();

        two.network.online = true;
        await two.sync();
        assert.deepEqual(two.names(), []);
        assert.equal(cloudDoc('a')._removed, true);
    });
});

describe('keeping cloud reads small', () => {
    test('downloads only documents written since the last sync', async () => {
        const one = phone();
        for (const id of ['a', 'b', 'c']) await setDoc(doc(collection(null, 'members'), id), { name: id, date_updated: at('09:00') });
        await one.sync();

        moveClock(10 * MINUTE);
        await setDoc(doc(collection(null, 'members'), 'd'), {
            name: 'd',
            date_updated: at('12:10'),
            _synced_at: { toMillis: () => Date.now() },
        });
        server.reads = [];
        await one.sync();

        assert.deepEqual(server.reads, [{ name: 'members', incremental: true, count: 1 }]);
        assert.deepEqual(one.names(), ['a', 'b', 'c', 'd']);
    });

    test('runs a full comparison after a week, picking up documents with no server time', async () => {
        const one = phone();
        await one.sync();
        await setDoc(doc(collection(null, 'members'), 'old'), { name: 'Old app', date_updated: at('09:00') });

        await one.sync();
        assert.deepEqual(one.names(), [], 'an incremental sync cannot see it');

        moveClock(8 * DAY);
        await one.sync();
        assert.deepEqual(one.names(), ['Old app']);
    });

    test('skips an unforced sync that follows another within 15 seconds', async () => {
        const one = phone();
        await one.sync();
        server.reads = [];

        await one.repository.sync();
        assert.equal(server.reads.length, 0);

        moveClock(16_000);
        await one.repository.sync();
        assert.equal(server.reads.length, 1);
    });
});

describe('overlapping work', () => {
    test('an older upload finishing late does not mark a newer edit as delivered', async () => {
        const one = phone();
        await one.local.add(member('a', 'Ana', '09:00'));
        await one.sync();

        const send = one.cloud.set;
        let releaseFirst;
        one.cloud.set = (record) => new Promise((resolve) => (releaseFirst = () => resolve(send(record))));
        await one.repository.update('a', { name: 'First', date_updated: at('10:00') });
        await settle();

        one.cloud.set = async () => {
            throw new Error('offline');
        };
        await one.repository.update('a', { name: 'Second', date_updated: at('11:00') });
        await settle();

        releaseFirst();
        await settle();
        assert.equal(await storage.getItem(`sync-dirty:${one.name}`), '["a"]', 'still waiting to be sent');
        one.cloud.set = send;
        await one.sync();
        assert.equal(cloudDoc('a').name, 'Second');
    });

    test('an edit made while a sync is running is still sent by the next sync', async () => {
        const one = phone();
        await one.repository.add(member('a', 'Ana', '09:00'));
        await settle();
        await one.sync();

        // An edit that hasn't reached the cloud yet.
        const send = one.cloud.set;
        one.cloud.set = async () => {
            throw new Error('offline');
        };
        await one.repository.update('a', { name: 'First', date_updated: at('10:00') });
        await settle();
        one.cloud.set = send;

        // Hold the next sync while it uploads that edit, then edit again. The second upload fails.
        let release;
        one.cloud.set = (record) => new Promise((resolve) => (release = () => resolve(send(record))));
        const running = one.sync();
        await settle();
        one.cloud.set = async () => {
            throw new Error('offline');
        };
        await one.repository.update('a', { name: 'Second', date_updated: at('11:00') });
        await settle();
        release();
        await running;

        one.cloud.set = send;
        await one.sync();
        assert.equal(cloudDoc('a').name, 'Second');
    });
});
