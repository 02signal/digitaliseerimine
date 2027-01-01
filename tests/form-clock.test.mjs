import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import handler, { MIN_FILL_MS, MAX_FILL_MS } from '../api/subscribe.js';

const endpoint = 'https://ingress.invalid/mock';
const epoch = Date.parse('2026-12-01T10:00:00Z');

function sandbox(t) {
  const clock = { now: epoch, deliveries: [] };
  t.mock.method(Date, 'now', () => clock.now);
  t.mock.method(console, 'log', () => {});
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    assert.equal(url, endpoint);
    const sent = JSON.parse(opts.body);
    for (const key of ['form_ts', 'checkedAt', 'x-form-time', 'consent_purpose']) assert(!Object.hasOwn(sent, key));
    clock.deliveries.push(sent);
    return { ok: true, status: 202 };
  });
  const old = { ...process.env };
  process.env.AMOS_TOPIC_CAPTURE_URL = endpoint;
  delete process.env.TURNSTILE_SECRET_KEY;
  t.after(() => {
    for (const k of ['AMOS_TOPIC_CAPTURE_URL', 'TURNSTILE_SECRET_KEY']) {
      if (old[k] === undefined) delete process.env[k];
      else process.env[k] = old[k];
    }
  });
  return clock;
}

async function submit(body) {
  const res = {
    headers: new Headers(), setHeader(k, v) { this.headers.set(k, v); },
    status(code) { this.code = code; return this; }, json(value) { this.value = value; }
  };
  await handler({ method: 'POST', headers: { 'x-form-time': '1' }, body }, res);
  return { headers: res.headers, status: res.code, ok: res.code === 200, json: async () => res.value };
}

test('the same clock sample covers valid, ignored, expired and malformed requests', async t => {
  const clock = sandbox(t);
  const base = { kind: 'b2b_inquiry', email: 'demo@example.invalid', topic: 'projekt', company_name: 'Demo',
    form_ts: epoch - MIN_FILL_MS, checkedAt: 1 };
  let reference;
  for (const change of [{}, { website: 'filled' }, { form_ts: undefined }, { form_ts: base.form_ts + 1 }, { form_ts: epoch + 500000 }]) {
    const res = await submit({ ...base, ...change });
    assert.equal(res.headers.get('x-form-time'), String(epoch));
    assert.equal(res.headers.get('cache-control'), 'no-store');
    const result = [res.status, Object.fromEntries(res.headers), await res.json()];
    reference ??= result;
    assert.deepEqual(result, reference);
  }
  assert.equal(clock.deliveries.length, 1);
  for (const input of ['{', { ...base, form_ts: epoch - MAX_FILL_MS - 1 }]) {
    const res = await submit(input);
    assert.equal(res.status, 400);
    assert.equal(res.headers.get('x-form-time'), String(epoch));
  }
});

function visit(page, clock, offset, changeHeader) {
  const html = readFileSync(new URL('../dist/' + page + 'index.html', import.meta.url), 'utf8');
  const script = [...html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)].map(m => m[1]).filter(s => s.includes('window.createInquiryReceipt =') || s.includes('let formLoadedAt')).join('\n');
  const button = { textContent: 'Saada' }, status = {}, events = [], requests = [], timers = [], listeners = {};
  const fields = { email: 'demo@example.invalid', company: 'Demo', name: 'Demo', role: 'Omanik', consent: 'on',
    employees: '20-49', tools: 'Esimene', problem: 'Esimene' };
  let resets = 0;
  const form = {
    querySelector: q => q.startsWith('button') ? button : null, getAttribute() { return null; },
    addEventListener(type, fn) { listeners[type] = fn; }, reset() { resets++; }
  };
  const window = {
    location: {}, performance: { now: () => clock.now - epoch },
    digitaliseerimineTrack: (name, data) => events.push({ name, data }),
    digitaliseerimineGetAttribution: () => ({ utm_campaign: 'tegevjuht-kord' }),
    setTimeout: (fn, delay) => timers.push({ fn, at: clock.now + delay })
  };
  runInNewContext(script, {
    document: { querySelector: q => q === '#lead-form' ? form : q === '#form-status' ? status : null },
    FormData: class { get(k) { return fields[k] ?? null; } },
    Date: class extends Date { static now() { return clock.now + offset; } }, window,
    fetch: async (url, opts) => {
      assert.equal(url, '/api/subscribe');
      const body = JSON.parse(opts.body);
      requests.push(body);
      const response = await submit(body);
      if (requests.length === 1 && changeHeader) changeHeader(response.headers);
      clock.now += 270; // A slow response must not shorten the waiting period.
      return response;
    }
  });
  return { status, button, events, requests, window, get resets() { return resets; },
    edit(k, v) { fields[k] = v; listeners.input(); listeners.change(); },
    press: () => listeners.submit({ preventDefault() {} }),
    ready: () => timers.filter(timer => timer.at <= clock.now).forEach(timer => timer.fn()),
    successes: () => events.filter(e => e.name === 'lead_form_submit').length };
}

for (const page of ['', 'tehisaru-kasutamise-kord/']) {
  for (const offset of [500, 4000, 360000, -MAX_FILL_MS]) {
    test('/' + page + ' clock offset ' + offset + ' requires a new press after the reply', async t => {
      const clock = sandbox(t), ui = visit(page, clock, offset);
      clock.now += MIN_FILL_MS;
      const checkedAt = clock.now;
      await ui.press();
      assert.equal(clock.deliveries.length, 0);
      assert.equal(ui.resets, 0);
      assert.equal(ui.successes(), 0);
      assert.match(ui.status.textContent, /vastused on alles/);
      assert.equal(ui.events.at(-1).data.reason, offset > 0 ? 'time_retry' : 'stale');
      clock.now += MIN_FILL_MS - 1;
      await ui.press();
      clock.now++;
      ui.ready();
      assert.match(ui.status.textContent, /vajutage uuesti/);
      assert.equal(ui.requests.length, 1);
      await Promise.all([ui.press(), ui.press()]);
      assert.equal(ui.requests.length, 2);
      assert.equal(ui.requests[1].form_ts, checkedAt);
      assert.deepEqual({ ...ui.requests[1], form_ts: 0 }, { ...ui.requests[0], form_ts: 0 });
      assert.equal(clock.deliveries.length, 1);
      if (page) assert.match(clock.deliveries[0].request_summary, /Kampaania: tegevjuht-kord/);
      assert.equal(ui.resets, 1);
      assert.equal(ui.successes(), 1);
      assert.doesNotMatch(JSON.stringify(ui.events), /Demo|example|Esimene|[0-9]{10}/);
    });
  }

  test('/' + page + ' an uncertain success holds the original, but permits a new inquiry', async t => {
    const clock = sandbox(t);
    const field = page ? 'tools' : 'problem';
    for (const value of [null, '', 'not-a-number', '1.2e12', '0', '12345678901234', '9999999999999']) {
      const ui = visit(page, clock, 0, headers => value === null
        ? headers.delete('x-form-time') : headers.set('x-form-time', value));
      const before = clock.deliveries.length;
      clock.now += 5000;
      await ui.press();
      assert.equal(ui.events.at(-1).data.reason, 'time_unknown');
      assert.match(ui.status.textContent, /ei saanud kinnitada/);
      assert.equal(ui.resets, 0);
      assert.equal(ui.successes(), 0);
      clock.now += 60000;
      ui.ready();
      ui.edit('consent', ''); ui.edit('consent', 'on'); ui.edit(field, '  Esi mene  ');
      ui.edit('email', 'DEMO@example.invalid');
      assert.equal(ui.button.disabled, true);
      await ui.press();
      ui.edit(field, 'Uus');
      assert.equal(ui.button.disabled, false);
      ui.edit(field, 'Esimene');
      assert.equal(ui.button.disabled, true);
      await ui.press();
      assert.equal(ui.requests.length, 1);
      assert.equal(clock.deliveries.length, before + 1);
      assert.equal(ui.window.location.href, undefined);
      ui.edit(field, 'Uus');
      await ui.press();
      assert.equal(clock.deliveries.length, before + 2);
      clock.now += MIN_FILL_MS;
      ui.edit(field, 'Esimene');
      ui.edit('email', 'demo@example.invalid');
      assert.equal(ui.button.disabled, true);
      await ui.press();
      assert.equal(clock.deliveries.length, before + 2);
      assert.equal(ui.successes(), 1);
      assert.equal(ui.resets, 1);
    }
  });
}

test('editing only the question releases an uncertain request, restoring the question still holds it', async t => {
  const clock = sandbox(t);
  const ui = visit('tehisaru-kasutamise-kord/', clock, 0, headers => headers.delete('x-form-time'));
  clock.now += MIN_FILL_MS;
  ui.edit('question', 'Küsimus A');
  await ui.press();
  assert.equal(ui.button.disabled, true);
  ui.edit('question', 'Küsimus B');
  assert.equal(ui.button.disabled, false);
  ui.edit('question', ' Küsimus A ');
  assert.equal(ui.button.disabled, true);
  ui.edit('question', 'Küsimus B');
  await ui.press();
  assert.equal(clock.deliveries.length, 2);
  assert.match(clock.deliveries[1].request_summary, /Soov: Küsimus B/);
  assert.equal(ui.successes(), 1);
});
