import type { SecurityEnv } from '../../../packages/security/src/index.js';

export interface AuthEnv extends SecurityEnv {
  APP_ENV: 'development' | 'test' | 'production';
  JWT_PRIVATE_JWK: string;
  SESSION_SECRET: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  OAUTH_CALLBACK_URL: string;
  ACCOUNTS_JSON?: string;
  GOOGLE_SELLERS_JSON?: string;
  SERVICE_CLIENTS_JSON?: string;
  ALLOWED_ORIGINS?: string;
  FRONTEND_ORIGIN?: string;
  AUTH_STORAGE?: 'registry' | 'postgres';
  AUTH_DATABASE_URL?: string;
  ADMIN_GOOGLE_SUBJECTS?: string;
}
