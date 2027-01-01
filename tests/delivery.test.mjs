// Test the built form and its shared receipt script. No real network, mail client or customer data.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const closed = 'Ühenduse võtmine on hetkel ajutiselt suletud. Proovi varsti uuesti või helista +372 5818 0435.';
function visit(page, first, history = { state: { unrelated: 5 }, replaceState(v) { this.state = v; } }, blank = false) {
  const html = readFileSync(new URL('../dist/' + page + 'index.html', import.meta.url), 'utf8');
  const scripts = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)].map(m => m[1])
    .filter(s => s.includes('window.createInquiryReceipt =') || s.includes('let formLoadedAt'));
  assert.equal(scripts.length, 2);
  const fields = {
    name: 'KliendiNimi', company: 'KliendiFirma', email: 'demo@example.invalid', phone: '12345678', consent: 'on',
    problem: 'KinnineTekst', question: 'KinnineTekst', tools: 'KinnineTarkvara'
  };
  if (blank) for (const k of Object.keys(fields)) fields[k] = '';
  const handlers = {}, posts = [], events = [], verify = { hidden: true }, button = { disabled: true }, status = {};
  const next = { hidden: true, addEventListener(type, cb) { assert.equal(type, 'click'); handlers.next = cb; } };
  const controls = { 'button[type="submit"]': button, '[data-check-receipt]': verify, '[data-different-inquiry]': next };
  let now = 1800000000000, resets = 0;
  const form = {
    querySelector: q => controls[q] ?? null, getAttribute: () => null,
    addEventListener(type, cb) { handlers[type] = cb; }, reset() { resets++; }
  };
  const window = { history, location: {}, digitaliseerimineTrack: (name, data) => events.push({ name, data }),
    addEventListener(type, cb) { handlers[type] = cb; }, requestAnimationFrame(fn) { fn(); } };
  runInNewContext(scripts.join('\n'), {
    document: { querySelector: q => q === '#lead-form' ? form : q === '#form-status' ? status : null },
    FormData: class { get(k) { return fields[k] ?? null; } },
    Date: class extends Date { static now() { return now; } }, window, AbortSignal,
    fetch: async (target, init) => {
      posts.push({ target, init });
      const reply = posts.length === 1 ? first : [200, { ok: true }];
      if (reply === 'offline') throw Error('offline');
      const [code, body] = reply;
      return new Response(body === 'invalid' ? '{' : JSON.stringify(body), { status: code, headers: { 'x-form-time': String(now) } });
    }
  });
  now += 5000;
  return { html, fields, button, status, events, posts, history, window, verify, next,
    edits: () => handlers.input(), advance: () => { now += 5000; }, other: () => handlers.next(), show: () => handlers.pageshow(),
    send: () => handlers.submit({ preventDefault() {} }), resets: () => resets,
    successes: () => events.filter(e => e.name === 'lead_form_submit').length };
}

for (const page of ['', 'tehisaru-kasutamise-kord/']) {
  test('/' + page + ' unresolved delivery retains answers but never opens an email or retries the same inquiry', async () => {
    for (const first of ['offline', [502, { message: 'Rejected' }], [503, {}], [503, { message: closed + '?' }],
      [200, 'invalid'], [200, { ok: 'true' }], [202, { ok: true }], [400, 'invalid'], [400, { message: '  ' }]]) {
      const ui = visit(page, first);
      await Promise.all([ui.send(), ui.send()]);
      assert.equal(ui.posts[0].target, '/api/subscribe');
      assert.ok(ui.posts[0].init.signal instanceof AbortSignal);
      assert.equal(ui.posts.length, 1);
      assert.equal(ui.successes(), 0);
      assert.equal(ui.resets(), 0);
      assert.equal(ui.verify.hidden, false);
      assert.equal(ui.next.hidden, true);
      assert.equal(ui.window.location.href, undefined);
      assert.equal(ui.button.disabled, true);
      assert.match(ui.status.textContent, /ei saanud kinnitada/);
      assert.deepEqual(Object.keys(ui.history.state).sort(), ['digitaliseeriminePending', 'unrelated']);
      assert.equal(ui.history.state.digitaliseeriminePending, true);
      assert.doesNotMatch(JSON.stringify([ui.events, ui.history.state]), /Kinnine|Kliendi|demo@|12345678/);
      ui.advance(); ui.fields.email = 'DEMO@example.invalid'; ui.edits(); await ui.send();
      assert.equal(ui.posts.length, 1);
      const key = page ? 'question' : 'problem';
      ui.fields[key] = 'TeineTöö'; ui.edits(); assert.equal(ui.button.disabled, false);
      await ui.send(); assert.equal(ui.posts.length, 2); assert.equal(ui.successes(), 1);
      ui.fields[key] = 'KinnineTekst'; ui.edits(); ui.advance(); await ui.send();
      assert.equal(ui.posts.length, 2);
      assert.equal(ui.verify.hidden, false);
    }
  });
  test('/' + page + ' a definite refusal allows a new deliberate press, without a false conversion', async () => {
    for (const first of [[400, { message: 'Rejected' }], [429, {}], [503, { message: closed }], [400, { code: 'form_stale' }]]) {
      const ui = visit(page, first);
      await ui.send();
      assert.equal(ui.successes(), 0); assert.equal(ui.resets(), 0);
      assert.equal(ui.button.disabled, false); assert.equal(ui.verify.hidden, true);
      assert.equal(ui.window.location.href, undefined);
      assert.equal(ui.posts.length, 1); assert.equal(ui.history.state.digitaliseeriminePending, undefined);
      ui.advance(); await Promise.all([ui.send(), ui.send()]);
      assert.equal(ui.posts.length, 2); assert.equal(ui.successes(), 1); assert.equal(ui.resets(), 1);
    }
  });
  test('/' + page + ' a fresh document for an unresolved history entry requires an explicit new choice', async () => {
    const first = visit(page, 'offline'); await first.send();
    const ui = visit(page, [200, { ok: true }], first.history);
    assert.equal(ui.verify.hidden, false); assert.equal(ui.next.hidden, false);
    ui.edits(); await ui.send(); assert.equal(ui.posts.length, 0);
    ui.other(); assert.equal(ui.posts.length, 0);
    await ui.send(); assert.equal(ui.posts.length, 0); assert.match(ui.status.textContent, /teist küsimust/);
    assert.equal(ui.next.hidden, true); assert.equal(ui.history.state.unrelated, 5);
    ui.fields.company = 'TeineFirma'; ui.edits(); await ui.send();
    assert.equal(ui.posts.length, 1); assert.equal(ui.successes(), 1);
    assert.equal(ui.history.state.digitaliseeriminePending, true);
    ui.fields.company = 'KliendiFirma'; ui.edits(); ui.advance(); await ui.send();
    assert.equal(ui.posts.length, 1);
  });
  test('/' + page + ' editing before choosing a new inquiry keeps the restored version on hold', async () => {
    const first = visit(page, 'offline'); await first.send();
    const ui = visit(page, [200, { ok: true }], first.history, true);
    Object.assign(ui.fields, first.fields); ui.show();
    const field = page ? 'question' : 'problem';
    ui.fields[field] = 'Teine töö'; ui.edits(); ui.other(); assert.equal(ui.button.disabled, false);
    ui.fields[field] = 'KinnineTekst'; ui.edits(); await ui.send(); assert.equal(ui.posts.length, 0);
    ui.fields[field] = 'Teine töö'; ui.edits(); await ui.send(); assert.equal(ui.successes(), 1);
  });
  test('/' + page + ' no restored email means an empty form stays usable', async () => {
    const first = visit(page, 'offline'); await first.send();
    const ui = visit(page, [200, { ok: true }], first.history, true);
    ui.show(); assert.equal(ui.button.disabled, false); assert.equal(ui.next.hidden, true);
    assert.equal(ui.verify.hidden, false);
    assert.equal(ui.history.state.digitaliseeriminePending, undefined);
    Object.assign(ui.fields, first.fields, { company: 'UusFirma' }); ui.edits(); await ui.send();
    assert.equal(ui.posts.length, 1); assert.equal(ui.successes(), 1);
  });
  test('/' + page + ' privacy opens separately and the optional check link contains only a fixed subject', () => {
    const f = visit(page, 'offline').html.match(/<form\b[^>]*data-site-lead-form[\s\S]*?<\/form>/)[0];
    assert.match(f, /href="\/privaatsus\/" target="_blank" rel="noopener noreferrer"[^>]*>[^<]*avaneb uuel vahelehel/);
    const mail = new URL(f.match(/data-check-receipt[^>]*>[\s\S]*?<a href="([^"]+)"/)[1]);
    assert.equal(mail.protocol, 'mailto:'); assert.equal(mail.pathname, 'info@02signal.ai');
    const service = page ? 'Tehisaru kasutamise kord' : 'Esimese töö soovitus';
    assert.deepEqual([...mail.searchParams], [['subject', service + ' · Kas minu päring jõudis kohale?']]);
    assert.doesNotMatch(f, /window\.location\.href\s*=|mailFallback|sessionStorage|localStorage/);
  });
}
