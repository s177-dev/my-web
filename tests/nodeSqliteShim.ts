import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);
const mod = nodeRequire('node:sqlite') as typeof import('node:sqlite');

export const DatabaseSync = mod.DatabaseSync;
