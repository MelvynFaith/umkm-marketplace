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

export function paymentSecrets(
  source: Record<string, string | undefined>,
  auth: { JWT_PUBLIC_JWK?: string },
  sharedDatabases: string[] = []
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

  const dbUrl = source.PAYMENT_DATABASE_URL;
  if (typeof dbUrl !== 'string' || !dbUrl.startsWith('postgresql://') || !dbUrl.includes('-pooler.') || !dbUrl.includes('sslmode=verify-full')) {
    throw new PaymentDeploymentError('PAYMENT_RUNTIME_DATABASE_URL_REQUIRED');
  }
  if (sharedDatabases.includes(dbUrl)) {
    throw new PaymentDeploymentError('PAYMENT_DATABASE_SHARED_WITH_OTHER_SERVICE');
  }

  const jwk = auth.JWT_PUBLIC_JWK;
  if (typeof jwk !== 'string' || !jwk.includes('"kty":"RSA"')) {
    throw new PaymentDeploymentError('JWT_PUBLIC_JWK_REQUIRED');
  }

  return {
    PAYMENT_DATABASE_URL: dbUrl,
    XENDIT_SECRET_KEY: secretKey,
    XENDIT_CALLBACK_TOKEN: callbackToken,
    JWT_PUBLIC_JWK: jwk,
  };
}

export function paymentWorkerConfig(
  template: any,
  state: { issuer?: string; gatewayUrl?: string },
  mainPath: string
): any {
  if (!state.issuer || !state.gatewayUrl) {
    throw new PaymentDeploymentError('GATEWAY_PRODUCTION_STATE_REQUIRED');
  }
  if (!template || template.name !== 'umkm-payment') {
    throw new PaymentDeploymentError('PAYMENT_TEMPLATE_INVALID');
  }
  if (!template.queues || !template.queues.consumers || !template.queues.producers) {
    throw new PaymentDeploymentError('PAYMENT_QUEUE_BINDINGS_REQUIRED');
  }
  return {
    ...template,
    main: mainPath,
    vars: {
      ...template.vars,
      JWT_ISSUER: state.issuer,
      GATEWAY_URL: state.gatewayUrl,
    },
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
