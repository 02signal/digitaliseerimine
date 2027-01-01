import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = path => readFileSync(new URL('../'+path,import.meta.url),'utf8');
const page = read('dist/index.html');
const code = read('src/pages/index.astro');

test('The customer decides whether to ask for a funding check',()=>{
  const answers=page.match(/<select id="support"[^>]*>[\s\S]*?<\/select>/)?.[0];
  assert.match(answers,/^<select [^>]+>\s*<option value="">Jätan vahele/);
  assert.doesNotMatch(answers,/\brequired\b|\bselected\b/);
  assert.match(code,/\.\.\.\(payload.support \? \{ support_interest: payload.support \} : \{\}\)/);
});
test('Sample numbers are not input and exact estimates stay out of statistics',()=>{
  const numbers=page.match(/<input[^>]*data-manual-input[^>]*>/g);
  assert.equal(numbers.length,3);
  for(const item of numbers) assert.doesNotMatch(item,/\svalue=/);
  assert.doesNotMatch(code,/monthly_hours:|monthly_cost:/);
  assert.match(code,/rawHours \* hourlyCost/);
});
