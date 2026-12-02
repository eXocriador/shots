import type { ErrorEvent } from '@sentry/node';
import { describe, expect, it } from 'vitest';
import { scrubEvent } from './sentry.js';

describe('Sentry scrub', () => {
  it('drops bodies, cookies, queries and the person; masks credential headers', () => {
    const event = scrubEvent({
      type: undefined,
      user: { email: 'a@example.com' },
      request: { url: 'https://shots.example.com/api/shots?k=v', data: '{"steps":[]}', cookies: { shots: 'x' }, query_string: 'k=v', headers: { Authorization: 'Bearer k', 'user-agent': 'ua' } },
      breadcrumbs: [{ message: 'm', data: { url: 'https://x.example.com/?t=1' } }],
    } as ErrorEvent);
    expect(event.user).toBeUndefined();
    expect(event.request).toEqual({ url: 'https://shots.example.com/api/shots', headers: { Authorization: '[Filtered]', 'user-agent': 'ua' } });
    expect(event.breadcrumbs?.[0]?.data).toBeUndefined();
  });
});
