import { readFile } from 'node:fs/promises';
import { parseEnv } from 'node:util';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export class PaymentDeploymentError extends Error {}

export function preparePaymentSecrets(
  previous: Record<string, string>,
  source: Record<string, string | undefined>
): Record<string, string> {
  const secretKey = source.XENDIT_SECRET_KEY;
  if (
    typeof secretKey !== 'string' ||
    !/^xnd_[A-Za-z0-9_-]+$/.test(secretKey) ||
    /REPLACE_ME|placeholder/i.test(secretKey)
  ) throw new PaymentDeploymentError('XENDIT_SECRET_KEY_REQUIRED');
  const callbackToken = source.XENDIT_CALLBACK_TOKEN;
  if (
    typeof callbackToken !== 'string' ||
    callbackToken.length < 16 ||
    /\s/.test(callbackToken) ||
    /REPLACE_ME|placeholder/i.test(callbackToken)
  ) throw new PaymentDeploymentError('XENDIT_CALLBACK_TOKEN_REQUIRED');

  return {
    ...previous,
    XENDIT_SECRET_KEY: secretKey,
    XENDIT_CALLBACK_TOKEN: callbackToken,
  };
}

async function validateLocalConfig(): Promise<void> {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const local = parseEnv(await readFile(resolve(root, 'services/payment/.dev.vars'), 'utf8'));
  preparePaymentSecrets({}, local);
  console.log(JSON.stringify({
    ok: true,
    provider: 'xendit',
    secretsConfigured: true,
    secretsWritten: false,
  }));
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  validateLocalConfig().catch(error => {
    console.error(JSON.stringify({
      ok: false,
      code: error instanceof PaymentDeploymentError ? error.message : 'PAYMENT_DEPLOYMENT_CONFIG_FAILED',
    }));
    process.exitCode = 1;
  });
}
