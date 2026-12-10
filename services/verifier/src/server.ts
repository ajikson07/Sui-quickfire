import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createVerifierApp } from './app.ts';
import { loadVerifierConfig } from './config.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, '../.env') });

const config = loadVerifierConfig(process.env);
const app = createVerifierApp({ config });

app.listen(config.port, '0.0.0.0', () => {
  console.log(
    `[sui-quickfire-verifier] listening on http://0.0.0.0:${config.port} (network=${config.suiNetwork}, pubkey=${config.verifierPublicKeyHex}, ephemeral=${config.ephemeralKeys})`,
  );
});
