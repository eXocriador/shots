import { z } from 'zod';
import type { SetInput } from './repo.js';
import { parseShootRequest, resolveTarget, shootRequestSchema, TargetRefused } from './targets.js';
import { LIMITS, type Product, type ShootRequest, type ShotSet } from './types.js';

// Saved sets: the body of POST/PUT /api/sets and the runs a set makes. A page is checked like a ShootRequest target.

export const SET_NAME = /^[a-z0-9][a-z0-9-]{0,40}$/;

const pageSchema = shootRequestSchema.pick({ product: true, path: true, waitFor: true, steps: true }).required({ product: true, path: true });
const variants = shootRequestSchema.pick({ themes: true, widths: true, fullPage: true, role: true });

export const setSchema = z.strictObject({
  name: z.string().regex(SET_NAME),
  pages: z.array(pageSchema).min(1).max(LIMITS.setPages),
  ...variants.required().shape,
});

/** The override of one run: themes and widths only. */
export const overrideSchema = shootRequestSchema.pick({ themes: true, widths: true, audit: true }).strict();

const reason = (error: z.ZodError) => error.issues.map((i) => `${i.path.join('.') || 'body'} ${i.message}`).join('; ');

/** A set body, whole or refused: any bad page, host or limit throws `TargetRefused` and nothing is stored. */
export function parseSet(body: unknown, products: Pick<Product, 'id' | 'hosts'>[]): SetInput {
  const parsed = setSchema.safeParse(body);
  if (!parsed.success) throw new TargetRefused('BAD_REQUEST', reason(parsed.error));
  const { name, pages, themes, widths, fullPage, role } = parsed.data;
  const clean = parseShootRequest({ themes, widths, fullPage, role });
  const out = pages.map((page) => {
    const target = resolveTarget(parseShootRequest({ ...page, ...clean }), products);
    return { product: target.product, path: target.path, ...(page.waitFor ? { waitFor: page.waitFor } : {}), ...(page.steps ? { steps: page.steps } : {}) };
  });
  return { name, pages: out, themes: clean.themes, widths: clean.widths, fullPage: clean.fullPage, role: clean.role };
}

type Override = { themes?: ShootRequest['themes']; widths?: ShootRequest['widths']; audit?: boolean };

export function parseOverride(body: unknown): Override {
  const parsed = overrideSchema.safeParse(body ?? {});
  if (!parsed.success) throw new TargetRefused('BAD_REQUEST', reason(parsed.error));
  const { themes, widths, audit } = parsed.data;
  return { ...(themes ? { themes: [...new Set(themes)] } : {}), ...(widths ? { widths: [...new Set(widths)] } : {}), ...(audit ? { audit: true } : {}) };
}

/** One run request per page, every one resolved against the current product list (a gone product refuses the whole shoot). */
export function runsOf(set: ShotSet, override: Override, products: Pick<Product, 'id' | 'hosts'>[]) {
  return set.pages.map((page) => {
    const request = parseShootRequest({
      product: page.product,
      path: page.path,
      themes: override.themes ?? set.themes,
      widths: override.widths ?? set.widths,
      fullPage: set.fullPage,
      role: set.role,
      ...(page.waitFor ? { waitFor: page.waitFor } : {}),
      ...(page.steps ? { steps: page.steps } : {}),
      ...(override.audit ? { audit: true } : {}),
    });
    const target = resolveTarget(request, products);
    return { product: target.product, path: target.path, request: { ...request, set: set.name } };
  });
}
