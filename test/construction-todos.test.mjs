import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

const source = await readFile(new URL('../app/features/construction-progress/todos.js', import.meta.url), 'utf8');

function setup() {
  const inputs = ['', ''].map(value => ({ dataset: { todoInput: 'site' }, value, readOnly: false }));
  const writes = [];
  const alerts = [];
  const window = {};
  runInNewContext(source, {
    window,
    currentUser: { uid: 'test-owner' },
    db: {},
    collection: (_, name) => name,
    serverTimestamp: () => null,
    setSyncing() {},
    setSynced() {},
    console: { warn() {} },
    alert: message => alerts.push(message),
    document: { querySelectorAll: () => inputs },
    addDoc: (path, record) => new Promise((resolve, reject) => {
      writes.push({ path, record, resolve, reject });
    })
  });
  return { inputs, writes, alerts, add: input => window.addManualTodo('site', input) };
}

test('while saving, Enter cannot duplicate a todo, and subsequent entries still save', async () => {
  const { inputs, writes, add } = setup();
  inputs[0].value = ' 第一筆 ';
  const first = add(inputs[0]);
  await add(inputs[1]);
  assert.equal(writes.length, 1);
  assert.equal(writes[0].path, 'userTodos');
  assert.equal(writes[0].record.uid, 'test-owner');
  assert.equal(writes[0].record.projId, 'site');
  assert.equal(writes[0].record.text, '第一筆');
  assert.ok(inputs.every(input => input.readOnly && input.value === ' 第一筆 '));
  writes[0].resolve({ id: 'first' });
  await first;
  assert.ok(inputs.every(input => !input.readOnly && input.value === ''));

  inputs[0].value = '第二筆';
  const second = add(inputs[0]);
  assert.equal(writes.length, 2);
  assert.equal(writes[1].record.text, '第二筆');
  writes[1].resolve({ id: 'second' });
  await second;
});

test('a failed save shows an error and restores the exact draft for retry', async () => {
  const { inputs, writes, alerts, add } = setup();
  inputs[0].value = ' 要保留的原文 ';
  const first = add(inputs[0]);
  writes[0].reject(new Error('mock write rejected'));
  await first;
  assert.equal(alerts.length, 1);
  assert.match(alerts[0], /未能儲存/);
  assert.ok(inputs.every(input => !input.readOnly && input.value === ' 要保留的原文 '));
  const retry = add(inputs[0]);
  assert.equal(writes[1].record.text, '要保留的原文');
  writes[1].resolve({ id: 'saved' });
  await retry;
  assert.ok(inputs.every(input => input.value === ''));
});
