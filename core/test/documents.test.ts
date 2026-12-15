import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { Documents } from '../src/documents.ts';
import { Store } from '../src/store.ts';

const tempDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'faro-docs-'));

test('documents are sealed at rest and read back whole', () => {
  const dir = tempDir();
  const docs = new Documents(new Store(dir), dir);
  const data = Buffer.from('%PDF-1.4 my driving licence');
  const doc = docs.add(data, { title: 'Licencia', category: 'driving', mime: 'application/pdf', expires: '2030-01-31', source: 'owner' });
  const onDisk = fs.readFileSync(path.join(dir, 'documents', `${doc.id}.sealed`));
  assert.equal(onDisk.includes(Buffer.from('driving licence')), false);
  assert.deepEqual(docs.read(doc.id), data);
  assert.equal(docs.list()[0]?.title, 'Licencia');
  assert.equal(docs.remove(doc.id), true);
  assert.equal(docs.list().length, 0);
});

test('copies handed in by the agent are sealed and the drop folder is emptied', () => {
  const dir = tempDir();
  const drop = path.join(dir, 'drop');
  fs.mkdirSync(drop);
  const docs = new Documents(new Store(dir), dir);
  const old = Date.now() / 1000 - 60;
  const write = (name: string, body: string) => {
    fs.writeFileSync(path.join(drop, name), body);
    fs.utimesSync(path.join(drop, name), old, old);
  };
  write('poliza.pdf', '%PDF insurance');
  write('poliza.pdf.json', JSON.stringify({ title: 'Seguro del coche', category: 'insurance', expires: '2027-05-01' }));
  write('notes.txt', 'not a document');
  assert.equal(docs.importDrop(drop), 1);
  assert.deepEqual(fs.readdirSync(drop), []);
  const [doc] = docs.list();
  assert.equal(doc?.title, 'Seguro del coche');
  assert.equal(doc?.source, 'agent');
  assert.equal(doc?.expires, '2027-05-01');
  // A renewed copy replaces the card's file.
  write('poliza2.pdf', '%PDF renewed');
  write('poliza2.pdf.json', JSON.stringify({ replaces: doc!.id, expires: '2028-05-01' }));
  assert.equal(docs.importDrop(drop), 1);
  assert.equal(docs.list().length, 1);
  assert.equal(docs.read(doc!.id)?.toString(), '%PDF renewed');
  assert.equal(docs.get(doc!.id)?.expires, '2028-05-01');
});

test("a phone's documents key is kept alone, found by id, and replaced by a newer one", async () => {
  const { DocumentKeys } = await import('../src/document-keys.ts');
  const dir = tempDir();
  const keys = new DocumentKeys(new Store(dir));
  assert.equal(keys.get(), undefined);
  keys.set({ id: 'first', publicKey: new Uint8Array([1, 2, 3]), counter: 0, transports: ['internal'] });
  assert.deepEqual([...keys.find('first')!.publicKey], [1, 2, 3]);
  keys.touch('first', 7);
  assert.equal(keys.get()!.counter, 7);
  keys.set({ id: 'second', publicKey: new Uint8Array([9]), counter: 0, transports: [] });
  assert.equal(keys.find('first'), undefined);
  assert.equal(keys.get()!.id, 'second');
  keys.remove();
  assert.equal(keys.get(), undefined);
});
