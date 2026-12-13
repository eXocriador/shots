import type { ErrorEvent, NodeOptions } from '@sentry/node';

// What a Sentry event must never carry: request bodies, cookies, query strings and credential headers (a shot's
// request may hold a robot step's typed text; a header may hold a key), and who the person was.

/**
 * What the SDK itself may collect. Every category defaults to on (Sentry 11), so each is named: an event is the
 * error, its stack with source lines, the method and URL path, and the runtime.
 */
export const DATA_COLLECTION: NonNullable<NodeOptions['dataCollection']> = {
  userInfo: false,
  cookies: false,
  httpHeaders: false,
  httpBodies: [],
  urlQueryParams: false,
  databaseQueryData: false,
  queues: false,
  stackFrameVariables: false,
  graphQL: { document: false, variables: false },
  genAI: { inputs: false, outputs: false },
  mcp: { inputs: false, outputs: false },
};

const SECRET_HEADERS = new Set(['authorization', 'proxy-authorization', 'cookie', 'set-cookie', 'x-api-key']);

export function scrubEvent(event: ErrorEvent): ErrorEvent {
  const req = event.request;
  if (req) {
    delete req.data;
    delete req.cookies;
    delete req.query_string;
    delete req.env;
    if (req.url) req.url = req.url.split('?')[0]!;
    if (req.headers) for (const name of Object.keys(req.headers)) if (SECRET_HEADERS.has(name.toLowerCase())) req.headers[name] = '[Filtered]';
  }
  delete event.user;
  for (const crumb of event.breadcrumbs ?? []) delete crumb.data;
  return event;
}
