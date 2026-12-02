import { describe, expect, it } from 'vitest';
import { describeStep, reason, where } from './capture.js';

describe('failure text', () => {
  it('reason: the first line, no colours, no query strings', () => {
    const error = new Error(
      '\u001b[31mpage.goto: net::ERR_ABORTED at https://docs.example.com/auth/callback?code=secret&state=x\u001b[39m\nCall log:\n  - navigating',
    );
    expect(reason(error)).toBe('page.goto: net::ERR_ABORTED at https://docs.example.com/auth/callback');
    expect(reason('x'.repeat(400))).toHaveLength(300);
  });

  it('where: origin and path only', () => {
    expect(where('https://a.test/p/q?code=1#f')).toBe('https://a.test/p/q');
    expect(where('nope')).toBe('an unreadable address');
  });

  it('describeStep names the step by what it does', () => {
    expect(describeStep({ click: "button:has-text('Skip')" })).toBe(`click "button:has-text('Skip')"`);
    expect(describeStep({ type: ['textarea', 'secret text'] })).toBe('type into "textarea"');
    expect(describeStep({ scroll: -300 })).toBe('scroll -300');
    expect(describeStep({ wait: 500 })).toBe('wait 500 ms');
  });
});
