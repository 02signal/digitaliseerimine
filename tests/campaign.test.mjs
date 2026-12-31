// Built scripts only. A fake local handler records a synthetic request, never sends it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const offer = '/tehisaru-kasutamise-kord/';
const source = '/?utm_source=linkedin&utm_medium=paid_social&utm_campaign=first&utm_content=c&li_fat_id=discard';
const home = 'https://digitaliseerimine.ee/';
function visit(path, store = new Map(), referrer = '') {
  const location = new URL(path, home);
  const html = readFileSync(new URL('../dist' + location.pathname + 'index.html', import.meta.url), 'utf8');
  const scripts = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)].map(match => match[1]);
  const handlers = {}, events = [], button = {}, status = {};
  let request;
  const form = {
    addEventListener(type, fn) { handlers[type] = fn; },
    getAttribute: () => null,
    querySelector: q => q === 'button[type="submit"]' ? button : null,
    reset() {}
  };
  class Anchor {
    constructor(tag) {
      this.tag = tag;
      this.href = new URL(this.getAttribute('href').replaceAll('&amp;', '&'), location).href;
    }
    getAttribute(key) { return this.tag.match(new RegExp(key + '="([^"]*)"'))?.[1] || null; }
    get pathname() { return new URL(this.href).pathname; }
    closest() { return this; }
  }
  const fields = {company: 'TEST', email: 'test@example.invalid', employees: '20', role: 'omanik', consent: 'on'};
  const window = { location, dispatchEvent: event => events.push(event.detail) };
  const ctx = {
    window, URL, URLSearchParams, CustomEvent, Element: Anchor, HTMLAnchorElement: Anchor,
    document: {
      referrer, title: 'Test',
      addEventListener(type, fn) { handlers[type] = fn; },
      querySelector: q => q === '#lead-form' ? form : q === '#form-status' ? status : null
    },
    sessionStorage: {getItem: key => store.get(key), setItem: (key, value) => store.set(key, value)},
    FormData: class { get(key) { return fields[key] ?? null; } },
    fetch: async (url, init) => {
      assert.equal(url, '/api/subscribe');
      request = JSON.parse(init.body);
      return {ok: true, status: 200, json: async () => ({ok: true})};
    }
  };
  runInNewContext(scripts.find(s => s.includes('window.digitaliseerimineGetAttribution =')), ctx);
  return {
    html, window, events,
    click(label) {
      const tag = [...html.matchAll(/<a\b[^>]+>/g)].find(([t]) => t.includes('data-track-label="' + label + '"'));
      assert.ok(tag, label);
      handlers.click({target: new Anchor(tag[0])});
      return events.at(-1).params;
    },
    async submit() {
      runInNewContext(scripts.find(s => s.includes('const campaignTag')), ctx);
      await handlers.submit({preventDefault() {}});
      assert.equal(request.kind, 'b2b_inquiry');
      assert.equal(events.at(-1).eventName, 'lead_form_submit');
      return request.request_summary;
    }
  };
}

test('the internal home-to-offer step keeps the campaign and CTA in the inquiry', async () => {
  const store = new Map();
  visit(source, store).click('home_tehisaru_kord');
  const entry = visit(offer, store, home);
  assert.match(await entry.submit(), /Kampaania: first$/);
  const p = entry.events.at(-1).params;
  assert.equal(p.utm_content, 'c');
  assert.equal(p.click_id_type, 'li_fat_id');
  assert.equal(p.last_cta_label, 'home_tehisaru_kord');
  assert.equal(p.landing_path, '/');
});

test('a partial ad, a direct visit and an organic return clear previous campaign, click and CTA', async () => {
  for (const [path, referrer, expected] of [
    [offer + '?utm_source=google&utm_medium=cpc', 'https://www.google.com/', 'google'],
    [offer + '?utm_source=google', home, 'google'],
    [offer + '?gclid=discard', home, ''],
    [offer, 'https://www.google.com/', ''],
    [offer, '', '']
  ]) {
    const store = new Map();
    visit(source, store).click('home_tehisaru_kord');
    const entry = visit(path, store, referrer);
    assert.doesNotMatch(await entry.submit(), /Kampaania:/);
    const p = entry.events.at(-1).params;
    assert.equal(p.utm_source, expected);
    assert.equal(p.utm_campaign, '');
    assert.equal(p.utm_content, '');
    assert.equal(p.click_id_type, path.includes('?gclid=') ? 'gclid' : '');
    assert.equal(p.last_cta_label, '');
    assert.equal(p.landing_path, offer);
  }
});

test('a new complete campaign replaces the old one and repeated reads retain this CTA', async () => {
  const store = new Map();
  visit(source, store).click('home_tehisaru_kord');
  const entry = visit(offer + '?utm_source=google&utm_medium=cpc&utm_campaign=second', store, home);
  entry.click('tehisaru_kliendikirja_naide');
  assert.match(await entry.submit(), /Kampaania: second$/);
  const p = entry.events.at(-1).params;
  assert.equal(p.utm_campaign, 'second');
  assert.equal(p.utm_content, '');
  assert.equal(p.click_id_type, '');
  assert.equal(p.last_cta_label, 'tehisaru_kliendikirja_naide');
});

test('ambiguous and malformed tags cannot become a campaign in the inquiry', async () => {
  for (const tags of ['utm_campaign=a&utm_campaign=b', 'utm_campaign=not+a+code', 'utm_campaign=' + 'x'.repeat(61)]) {
    const entry = visit(offer + '?' + tags);
    assert.doesNotMatch(await entry.submit(), /Kampaania:/);
  }
});

test('analytics and local storage keep no arbitrary query values, click IDs or referrer paths', () => {
  const store = new Map();
  const entry = visit(offer + '?utm_source=google&gclid=discard&q=discard#discard', store, 'https://example.org/discard');
  assert.equal(entry.click('tehisaru_link_privaatne_tehisaru').target_brand, '02ai');
  entry.click('tehisaru_kliendikirja_naide');
  assert.doesNotMatch(JSON.stringify([[...store], entry.events]), /discard/);
  const filtered = entry.window.digitaliseerimineBeforeSend('event', {
    url: entry.window.location.href, referrer: 'https://example.org/discard'
  });
  assert.equal(filtered.url, home.slice(0, -1) + offer + '?utm_source=google');
  assert.equal(filtered.referrer, 'https://example.org/');
  if (entry.html.includes('data-website-id=')) {
    assert.match(entry.html, /data-before-send="digitaliseerimineBeforeSend"/);
    assert.ok(entry.html.indexOf('window.digitaliseerimineBeforeSend =') < entry.html.indexOf('data-before-send='));
  }
});

test('storage blocked: this document still reports a valid campaign and accepts the inquiry', async () => {
  const blocked = () => { throw new Error('Storage unavailable'); };
  const entry = visit(offer + '?utm_campaign=' + 'x'.repeat(60), {get: blocked, set: blocked});
  assert.match(await entry.submit(), /Kampaania: x{60}$/);
  assert.equal(entry.events.at(-1).params.utm_campaign, 'x'.repeat(60));
});
