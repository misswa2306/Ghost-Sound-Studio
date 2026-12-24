import { getToken } from '@vercel/connect';

const connector = 'neon/ghost-sound-studio';
const neonApiBaseUrl = 'https://console.neon.tech/api/v2';

export async function resolveVercelNeonDatabaseUrl(
  environment = process.env,
  {
    getConnectToken = getToken,
    fetchImplementation = fetch
  } = {}
) {
  if (environment.DATABASE_URL) return environment.DATABASE_URL;
  if (environment.NODE_ENV !== 'production') return undefined;

  const requiredValues = {
    NEON_PROJECT_ID: environment.NEON_PROJECT_ID,
    NEON_DATABASE_NAME: environment.NEON_DATABASE_NAME,
    NEON_ROLE_NAME: environment.NEON_ROLE_NAME
  };
  const missingNames = Object.entries(requiredValues)
    .filter(([, value]) => !value?.trim())
    .map(([name]) => name);
  if (missingNames.length) {
    throw new Error(`Configuration Neon Connect incomplète : ${missingNames.join(', ')}.`);
  }

  const apiKey = await getConnectToken(connector, { subject: { type: 'app' } });
  const connectionUriUrl = new URL(
    `${neonApiBaseUrl}/projects/${encodeURIComponent(environment.NEON_PROJECT_ID)}/connection_uri`
  );
  connectionUriUrl.searchParams.set('database_name', environment.NEON_DATABASE_NAME);
  connectionUriUrl.searchParams.set('role_name', environment.NEON_ROLE_NAME);
  connectionUriUrl.searchParams.set('pooled', 'true');
  if (environment.NEON_BRANCH_ID) {
    connectionUriUrl.searchParams.set('branch_id', environment.NEON_BRANCH_ID);
  }

  const response = await fetchImplementation(connectionUriUrl, {
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${apiKey}`
    }
  });
  if (!response.ok) {
    throw new Error(`Neon Connect n’a pas pu obtenir l’URI PostgreSQL (HTTP ${response.status}).`);
  }

  const payload = await response.json();
  if (typeof payload?.uri !== 'string') {
    throw new Error('La réponse de Neon ne contient pas d’URI PostgreSQL.');
  }

  const databaseUrl = new URL(payload.uri);
  if (!['postgres:', 'postgresql:'].includes(databaseUrl.protocol)) {
    throw new Error('Neon a retourné un URI qui n’est pas PostgreSQL.');
  }
  if (!databaseUrl.hostname.includes('-pooler')) {
    throw new Error('Neon n’a pas retourné une URI PostgreSQL poolée.');
  }
  if (!databaseUrl.searchParams.has('sslmode')) {
    throw new Error('L’URI PostgreSQL de Neon ne contient pas de configuration TLS.');
  }

  return payload.uri;
}
