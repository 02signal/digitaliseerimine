import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { MIN_FILL_MS } from '../api/subscribe.js';

function visit(page) {
  const html = readFileSync(new URL('../dist/' + page + 'index.html', import.meta.url), 'utf8');
  const script = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)]
    .map(m => m[1]).filter(s => s.includes('window.createInquiryReceipt =') || s.includes('let formLoadedAt')).join('\n');
  assert.ok(script);
  assert.match(html, /id="form-status"[^>]*aria-live="polite"/);
  const fields = { email: 'test@example.invalid', name: 'Test', company: 'Test', consent: 'on', role: 'Test', size: '20', employees: '20' };
  const button = { disabled: true, removeAttribute() { this.disabled = false; } };
  const posts = [], events = [], status = {};
  let now = Date.now(), handler, resets = 0, stale = false;
  const form = {
    querySelector: key => key.startsWith('button') ? button : null,
    getAttribute: () => null,
    addEventListener(name, fn) { if (name === 'submit') handler = fn; },
    reset() { resets++; }
  };
  const window = { location: {}, digitaliseerimineTrack: (name, data) => events.push({ name, data }) };
  runInNewContext(script, {
    document: { querySelector: s => s === '#lead-form' ? form : s === '#form-status' ? status : null },
    window, Date: class extends Date { static now() { return now; } },
    FormData: class { get(key) { return fields[key] || null; } },
    fetch: async (url, opts) => {
      assert.equal(url, '/api/subscribe');
      posts.push(JSON.parse(opts.body));
      if (stale) { stale = false; return { ok: false, status: 400, json: async () => ({ code: 'form_stale' }) }; }
      return { ok: true, status: 200, headers: new Headers({ "x-form-time": String(now) }), json: async () => ({ ok: true }) };
    }
  });
  return { button, posts, events, fields, status, window, submit: () => handler({ preventDefault() {} }),
    advance: ms => { now += ms; }, time: () => now, resets: () => resets, expire: () => { stale = true; } };
}

for (const page of ['', 'tehisaru-kasutamise-kord/']) {
  test(page + ' · early, expired and repeat presses require a real new action', async () => {
    for (const phase of ['initial', 'local_expiry', 'server_expiry', 'clock_changed']) {
      const v = visit(page);
      if (phase === 'server_expiry') { v.advance(6000); v.expire(); await v.submit(); }
      if (phase === 'local_expiry') { v.advance(25 * 3600000); await v.submit(); }
      if (phase === 'clock_changed') { v.advance(-500); await v.submit(); }
      const start = v.time(), previous = phase === 'server_expiry' ? 1 : 0;
      v.advance(MIN_FILL_MS - 1);
      await v.submit();
      assert.match(v.status.textContent, /vastused on alles/i);
      assert.equal(v.resets(), 0);
      assert.equal(v.button.disabled, false);
      assert.equal(v.events.filter(e => e.name === 'lead_form_submit_attempt').length, previous);
      assert.equal(v.events.some(e => e.name === 'lead_form_submit'), false);
      assert.equal(v.events.at(-1).data.reason, phase === 'initial' ? 'early' : 'stale');
      assert.doesNotMatch(JSON.stringify(v.events), /test@example|Test/);
      v.advance(1);
      assert.equal(v.posts.length, previous);
      const first = v.submit();
      assert.equal(v.button.disabled, true);
      await Promise.all([first, v.submit()]);
      assert.equal(v.posts.length, previous + 1);
      assert.equal(v.posts.at(-1).form_ts, start);
      assert.equal(v.posts.at(-1).email, v.fields.email);
      assert.equal(v.resets(), 1);
      assert.equal(v.events.filter(e => e.name === 'lead_form_submit').length, 1);
      assert.equal(v.button.disabled, false);
      assert.equal(v.window.location.href, undefined);
    }
  });
  test(page + ' · optional analytics failure cannot lose an inquiry or open a draft', async () => {
    const v = visit(page);
    v.window.digitaliseerimineTrack = () => { throw Error('unavailable'); };
    await v.submit();
    assert.equal(v.posts.length, 0);
    v.advance(6000);
    await v.submit();
    assert.equal(v.posts.length, 1);
    assert.equal(v.resets(), 1);
    assert.equal(v.window.location.href, undefined);
  });
}
