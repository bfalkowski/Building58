// The store contract on a store whose ids are Jira keys, B58-123 and on, to show that a store's ids need not be numbers.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const contract = require('./ticket-store-contract.ts').default;
const keys = require('./key-store.ts');

contract('jira keys', () => keys.open());
