import assert from 'node:assert/strict';
import { test } from 'node:test';
import { resolveVercelNeonDatabaseUrl } from '../src/vercel-neon-connection.mjs';

const connectionParameters = {
  NODE_ENV: 'production',
  NEON_PROJECT_ID: 'steady-sound-12345678',
  NEON_DATABASE_NAME: 'ghost_sound_studio',
  NEON_ROLE_NAME: 'gss_owner',
  NEON_BRANCH_ID: 'br-main'
};

test('resolves a pooled Neon URL through the configured Vercel Connect app token', async () => {
  let tokenRequest;
  let apiRequest;
  const expectedUrl = 'postgresql://gss:private@ep-example-pooler.us-east-2.aws.neon.tech/ghost_sound_studio?sslmode=require&channel_binding=require';

  const databaseUrl = await resolveVercelNeonDatabaseUrl(connectionParameters, {
    async getConnectToken(connector, options) {
      tokenRequest = { connector, options };
      return 'fake-neon-api-key';
    },
    async fetchImplementation(url, options) {
      apiRequest = { url: new URL(url), options };
      return {
        ok: true,
        async json() {
          return { uri: expectedUrl };
        }
      };
    }
  });

  assert.equal(databaseUrl, expectedUrl);
  assert.deepEqual(tokenRequest, {
    connector: 'neon/ghost-sound-studio',
    options: { subject: { type: 'app' } }
  });
  assert.equal(apiRequest.url.pathname, '/api/v2/projects/steady-sound-12345678/connection_uri');
  assert.equal(apiRequest.url.searchParams.get('database_name'), 'ghost_sound_studio');
  assert.equal(apiRequest.url.searchParams.get('role_name'), 'gss_owner');
  assert.equal(apiRequest.url.searchParams.get('branch_id'), 'br-main');
  assert.equal(apiRequest.url.searchParams.get('pooled'), 'true');
  assert.equal(apiRequest.options.headers.Authorization, 'Bearer fake-neon-api-key');
});

test('leaves local SQLite configuration alone when DATABASE_URL is absent', async () => {
  const databaseUrl = await resolveVercelNeonDatabaseUrl({
    NODE_ENV: 'development'
  }, {
    getConnectToken() {
      assert.fail('Vercel Connect should not be called for local development.');
    }
  });

  assert.equal(databaseUrl, undefined);
});

test('requires Neon project, database, and role identifiers in production without DATABASE_URL', async () => {
  await assert.rejects(
    () => resolveVercelNeonDatabaseUrl({ NODE_ENV: 'production' }, {
      getConnectToken() {
        assert.fail('Do not request a token without the required Neon identifiers.');
      }
    }),
    /NEON_PROJECT_ID, NEON_DATABASE_NAME, NEON_ROLE_NAME/
  );
});
