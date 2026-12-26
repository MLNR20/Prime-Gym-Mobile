// Lets Node run the app's TypeScript directly: compiles .ts files with the project's own `typescript`
// package and swaps the Firebase and phone-storage modules for in-memory fakes. No extra dependencies.
import { existsSync, readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const fake = (name) => new URL(`./fakes/${name}`, import.meta.url).href;

const REPLACED = {
    'firebase/firestore': fake('firestore.mjs'),
    '../firebase/firebaseConfig': fake('firebaseConfig.mjs'),
    '@react-native-async-storage/async-storage': fake('asyncStorage.mjs'),
};

registerHooks({
    resolve(specifier, context, nextResolve) {
        if (REPLACED[specifier]) return { url: REPLACED[specifier], shortCircuit: true };
        // The app imports its own files without an extension, as Metro allows.
        if (specifier.startsWith('.') && context.parentURL?.endsWith('.ts')) {
            const url = new URL(`${specifier}.ts`, context.parentURL);
            if (existsSync(fileURLToPath(url))) return { url: url.href, shortCircuit: true };
        }
        return nextResolve(specifier, context);
    },
    load(url, context, nextLoad) {
        if (!url.endsWith('.ts')) return nextLoad(url, context);
        const { outputText } = ts.transpileModule(readFileSync(fileURLToPath(url), 'utf8'), {
            compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
        });
        return { format: 'module', source: outputText, shortCircuit: true };
    },
});
