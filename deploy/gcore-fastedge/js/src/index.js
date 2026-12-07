import { getEnv } from 'fastedge::env';
import { getSecret } from 'fastedge::secret';
import { handleRequest } from './proxy-core.mjs';

addEventListener('fetch', (event) => {
  event.respondWith(handleRequest(event.request, {
    secret: getSecret('SEGMENT_SIGNING_KEY') || '',
    env: {
      AZURE_MEDIA_ORIGIN: getEnv('AZURE_MEDIA_ORIGIN') || '',
      UPSTREAM_REFERER: getEnv('UPSTREAM_REFERER') || '',
      UPSTREAM_ORIGIN: getEnv('UPSTREAM_ORIGIN') || '',
      UPSTREAM_USER_AGENT: getEnv('UPSTREAM_USER_AGENT') || '',
      UPSTREAM_TIMEOUT_MS: getEnv('UPSTREAM_TIMEOUT_MS') || '900',
    },
  }));
});
