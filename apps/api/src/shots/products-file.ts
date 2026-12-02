import { readFileSync } from 'node:fs';
import { parseProducts } from './routes.js';

/** PRODUCTS_FILE: the body of `PUT /api/products` as JSON. Throws an error naming the file when it is unreadable or wrong. */
export function readProductsFile(path: string): { id: string; name: string; hosts: string[] }[] {
  let body: unknown;
  try {
    body = JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    throw new Error(`PRODUCTS_FILE ${path}: ${error instanceof Error ? error.message : String(error)}`);
  }
  const list = parseProducts(body);
  if (!list) throw new Error(`PRODUCTS_FILE ${path}: not {"products": [{"id", "name", "hosts": [...]}]} with unique ids and public host names`);
  return list;
}
