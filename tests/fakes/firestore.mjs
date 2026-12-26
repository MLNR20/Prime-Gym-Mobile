// An in-memory stand-in for the parts of `firebase/firestore` the app uses, shared by every "phone" in a test.

export class Timestamp {
    constructor(ms) {
        this.ms = ms;
    }
    static fromMillis(ms) {
        return new Timestamp(ms);
    }
    toMillis() {
        return this.ms;
    }
}

const SERVER_TIME = Symbol('serverTimestamp');
export const serverTimestamp = () => SERVER_TIME;

export const server = {
    collections: new Map(),
    reads: [],
    reset() {
        this.collections.clear();
        this.reads = [];
    },
    docs(name) {
        if (!this.collections.has(name)) this.collections.set(name, new Map());
        return this.collections.get(name);
    },
};

export const collection = (_db, name) => ({ name });
export const doc = (ref, id) => ({ name: ref.name, id });
export const where = (field, _operator, value) => ({ field, value });
export const query = (ref, filter) => ({ name: ref.name, filter });

export async function setDoc(ref, data) {
    const stored = { ...data };
    for (const [key, value] of Object.entries(stored)) {
        if (value === SERVER_TIME) stored[key] = new Timestamp(Date.now());
    }
    server.docs(ref.name).set(ref.id, stored);
}

export async function getDocs({ name, filter }) {
    // Only "field newer than a timestamp" is needed. Documents without the field never match, as in Firestore.
    const matches = [...server.docs(name)].filter(
        ([, data]) => !filter || (data[filter.field] && data[filter.field].toMillis() > filter.value.toMillis())
    );
    server.reads.push({ name, incremental: !!filter, count: matches.length });
    return { docs: matches.map(([id, data]) => ({ id, data: () => ({ ...data }) })) };
}
