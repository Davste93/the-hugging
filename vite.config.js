import fs from 'node:fs';
import { defineConfig } from 'vite';

const CERT_PATH =
  '/Users/davidstellini/.gemini/antigravity/brain/dd76745c-ffd1-41fc-a1c8-514194518ce6/scratch/dev-cert/cert.pem';
const KEY_PATH =
  '/Users/davidstellini/.gemini/antigravity/brain/dd76745c-ffd1-41fc-a1c8-514194518ce6/scratch/dev-cert/key.pem';

const useHttps =
  process.env.HTTPS === '1' &&
  fs.existsSync(CERT_PATH) &&
  fs.existsSync(KEY_PATH);

export default defineConfig({
  base: './',
  server: useHttps
    ? {
        https: {
          key: fs.readFileSync(KEY_PATH),
          cert: fs.readFileSync(CERT_PATH),
        },
      }
    : {},
});
