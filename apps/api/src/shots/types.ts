import type { RunErrorCode } from '@shots/contract';

export * from '@shots/contract';

/** A run's failure: `code` lands in `run.error`, the message in `run.errorDetail`; it never holds a secret. */
export class RunError extends Error {
  constructor(
    readonly code: RunErrorCode,
    message: string = code,
  ) {
    super(message);
  }
}
