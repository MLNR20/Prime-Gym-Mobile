const values = new Map();

export default {
    getItem: async (key) => values.get(key) ?? null,
    setItem: async (key, value) => void values.set(key, value),
    clear: async () => values.clear(),
};
