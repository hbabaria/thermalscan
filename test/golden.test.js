'use strict';
// Golden cases (test/golden/cases.js): the full result of each must stay exactly
// as kept in test/golden/<case>.json and .md. After a change meant to move the
// numbers, run `npm run golden -- --update` and commit the new files; the .md
// diff is the room-by-room evidence for review.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { buildAll } = require('./golden/golden.js');

const HINT = 'If this change is intended, run `npm run golden -- --update` and commit the diff.';

test('golden cases match their kept results', async (t) => {
  for (const c of await buildAll()) {
    await t.test(c.name, () => {
      const kept = JSON.parse(fs.readFileSync(path.join(__dirname, 'golden', `${c.name}.json`), 'utf8'));
      assert.deepEqual(c.json, kept, `${c.name}: results changed. ${HINT}`);
      assert.equal(c.md, fs.readFileSync(path.join(__dirname, 'golden', `${c.name}.md`), 'utf8'), `${c.name}: table changed. ${HINT}`);
    });
  }
});

test('the reference sheet case is the consultant total', async () => {
  const sheet = (await buildAll()).find((c) => c.name === 'reference-bungalow-sheet');
  assert.equal(sheet.json.building.tr.toFixed(2), '64.47');
});
