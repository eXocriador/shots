import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readProductsFile } from './products-file.js';

const file = (text: string) => {
  const path = join(mkdtempSync(join(tmpdir(), 'products-')), 'products.json');
  writeFileSync(path, text);
  return path;
};

describe('PRODUCTS_FILE', () => {
  it('reads the products, hosts unique', () => {
    const path = file(JSON.stringify({ products: [{ id: 'home', name: 'Home', hosts: ['example.com', 'example.com', 'www.example.com'] }] }));
    expect(readProductsFile(path)).toEqual([{ id: 'home', name: 'Home', hosts: ['example.com', 'www.example.com'] }]);
  });

  it.each([
    ['not JSON', '{'],
    ['the wrong shape', JSON.stringify([{ id: 'home' }])],
    ['a private host', JSON.stringify({ products: [{ id: 'db', name: 'DB', hosts: ['postgres'] }] })],
    ['an IP literal', JSON.stringify({ products: [{ id: 'ip', name: 'IP', hosts: ['10.0.0.1'] }] })],
    ['a repeated id', JSON.stringify({ products: [{ id: 'a', name: 'A', hosts: [] }, { id: 'a', name: 'B', hosts: [] }] })],
  ])('refuses %s with an error naming the file', (_, text) => {
    const path = file(text);
    expect(() => readProductsFile(path)).toThrow(path);
  });

  it('a missing file names itself', () => {
    expect(() => readProductsFile('/nonexistent/products.json')).toThrow('/nonexistent/products.json');
  });
});
