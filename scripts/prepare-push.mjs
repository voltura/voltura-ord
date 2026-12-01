// Local development only. Configure the same variable names as Sites secrets for production.
import { createECDH } from 'node:crypto';
import { writeFileSync } from 'node:fs';
const path = new URL('../.dev.vars', import.meta.url);
const key = createECDH('prime256v1');
key.generateKeys();
const privateKey = Buffer.from(key.getPrivateKey().toString('hex').padStart(64,'0'),'hex').toString('base64url');
try {
  writeFileSync(path, `ORD_PUSH_PUBLIC_KEY=${key.getPublicKey().toString('base64url')}\nORD_PUSH_PRIVATE_KEY=${privateKey}\n`, {mode:0o600, flag:'wx'});
} catch (error) {
  if (error.code === 'EEXIST') throw new Error('.dev.vars already exists; preserve its keys and other settings.');
  throw error;
}
console.log('Local notification keys saved in ignored .dev.vars. No key values were printed.');
