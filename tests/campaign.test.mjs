// Built scripts only. A fake local handler records a synthetic request, never sends it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

// Count even attempted accesses inside try/catch, including globalThis and window aliases.
function forbidStorage(window, sandbox, accesses) {
  for (const scope of [window, sandbox]) {
    for (const key of ['sessionStorage', 'localStorage']) {
      const fail = () => { accesses.push(key); throw new Error('Storage access: ' + key); };
      Object.defineProperty(scope, key, {get: fail, set: fail});
    }
  }
}

const offer = '/tehisaru-kasutamise-kord/';
const source = '/?utm_source=linkedin&utm_medium=paid_social&utm_campaign=first&utm_content=c&li_fat_id=discard';
const home = 'https://digitaliseerimine.ee/';
function visit(path, accesses = [], referrer = '') {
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
  let now = Date.now();
  const ctx = {
    Date: class extends Date { static now() { return now; } },
    window, URL, URLSearchParams, CustomEvent, Element: Anchor, HTMLAnchorElement: Anchor,
    document: {
      referrer, title: 'Test',
      addEventListener(type, fn) { handlers[type] = fn; },
      querySelector: q => q === '#lead-form' ? form : q === '#form-status' ? status : null
    },
    FormData: class { get(key) { return fields[key] ?? null; } },
    fetch: async (url, init) => {
      assert.equal(url, '/api/subscribe');
      request = JSON.parse(init.body);
      return {ok: true, status: 200, headers: new Headers({ "x-form-time": String(now) }), json: async () => ({ok: true})};
    }
  };
  forbidStorage(window, ctx, accesses);
  runInNewContext(scripts.find(s => s.includes('window.digitaliseerimineGetAttribution =')), ctx);
  return {
    html, window, events,
    click(label) {
      const tag = [...html.matchAll(/<a\b[^>]+>/g)].find(([t]) => t.includes('data-track-label="' + label + '"'));
      assert.ok(tag, label);
      const target = new Anchor(tag[0]);
      const href = target.href;
      handlers.click({target});
      assert.equal(target.href, href);
      return events.at(-1).params;
    },
    async submit({ interrupted = false, tools = '', question = '', minimal = false } = {}) {
      fields.tools = tools;
      fields.question = question;
      if (minimal) { fields.employees = ''; fields.role = ''; }
      if (interrupted) ctx.fetch = async (target, init) => {
        assert.equal(target, '/api/subscribe');
        request = JSON.parse(init.body);
        throw new Error('offline');
      };
      runInNewContext(scripts.find(s => s.includes('window.createInquiryReceipt =')), ctx);
      runInNewContext(scripts.find(s => s.includes('const campaignTag')), ctx);
      now += 5000; // the campaign tests use a fully filled form
      await handlers.submit({preventDefault() {}});
      if (interrupted) {
        assert.equal(window.location.href, new URL(path, home).href);
        assert.equal(button.disabled, true);
        assert.match(status.textContent, /ei saanud kinnitada/);
        assert.ok(!events.some(e => e.eventName === 'lead_form_submit'));
        return request.request_summary;
      }
      assert.equal(request.kind, 'b2b_inquiry');
      assert.equal(events.at(-1).eventName, 'lead_form_submit');
      return request.request_summary;
    }
  };
}

test('a home-page ad is counted on that page only, without tagging the link to the offer', async () => {
  const accesses = [];
  const first = visit(source, accesses);
  const click = first.click('home_tehisaru_kord');
  assert.match(first.html, /href="\/tehisaru-kasutamise-kord\/"[^>]+data-track-label="home_tehisaru_kord"/);
  assert.equal(click.utm_campaign, 'first');
  assert.equal(click.utm_content, 'c');
  assert.equal(click.click_id_type, 'li_fat_id');
  assert.equal(click.last_cta_label, 'home_tehisaru_kord');
  assert.equal(click.landing_path, '/');
  const entry = visit(offer, accesses, new URL(source, home).href);
  assert.doesNotMatch(await entry.submit(), /Kampaania:/);
  const p = entry.events.at(-1).params;
  assert.equal(p.landing_path, offer);
  for (const key of ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'click_id_type', 'last_cta_label']) {
    assert.equal(p[key], '', key);
  }
  assert.deepEqual(accesses, []);
});

test('direct ad to the offer retains all safe campaign tags and only the latest in-page CTA', async () => {
  const accesses = [];
  const page = visit(offer + source.slice(1), accesses);
  page.click('tehisaru_kliendikirja_naide');
  page.click('tehisaru_hero_naidis');
  page.window.digitaliseerimineGetLastCta().cta_label = 'changed';
  page.window.digitaliseerimineGetAttribution().utm_campaign = 'changed';
  assert.match(await page.submit(), /Kampaania: first$/);
  const p = page.events.at(-1).params;
  assert.deepEqual([p.utm_source, p.utm_medium, p.utm_campaign, p.utm_content],
    ['linkedin', 'paid_social', 'first', 'c']);
  assert.equal(p.last_cta_label, 'tehisaru_hero_naidis');
  assert.equal(p.last_cta_event, 'cta_click');
  assert.deepEqual(accesses, []);
});

test('a partial ad, a direct visit and an organic return clear previous campaign, click and CTA', async () => {
  for (const [path, referrer, expected] of [
    [offer + '?utm_source=google&utm_medium=cpc', 'https://www.google.com/', 'google'],
    [offer + '?utm_source=google', home, 'google'],
    [offer + '?gclid=discard', home, ''],
    [offer, 'https://www.google.com/', ''],
    [offer, '', '']
  ]) {
    const accesses = [];
    visit(source, accesses).click('home_tehisaru_kord');
    const entry = visit(path, accesses, referrer);
    assert.doesNotMatch(await entry.submit(), /Kampaania:/);
    const p = entry.events.at(-1).params;
    assert.equal(p.utm_source, expected);
    assert.equal(p.utm_campaign, '');
    assert.equal(p.utm_content, '');
    assert.equal(p.click_id_type, path.includes('?gclid=') ? 'gclid' : '');
    assert.equal(p.last_cta_label, '');
    assert.equal(p.landing_path, offer);
    assert.deepEqual(accesses, []);
  }
});

test('a new complete campaign replaces the old one and repeated reads retain this CTA', async () => {
  const accesses = [];
  visit(source, accesses).click('home_tehisaru_kord');
  const entry = visit(offer + '?utm_source=google&utm_medium=cpc&utm_campaign=second', accesses, home);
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

test('analytics keep no arbitrary query values, click IDs or referrer paths', () => {
  const accesses = [];
  const entry = visit(offer + '?utm_source=google&gclid=discard&q=discard#discard', accesses, 'https://example.org/discard');
  assert.equal(entry.click('tehisaru_link_privaatne_tehisaru').target_brand, '02ai');
  entry.click('tehisaru_kliendikirja_naide');
  assert.doesNotMatch(JSON.stringify(entry.events), /discard/);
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
  const accesses = [];
  const entry = visit(offer + '?utm_campaign=' + 'x'.repeat(60), accesses);
  assert.match(await entry.submit(), /Kampaania: x{60}$/);
  assert.equal(entry.events.at(-1).params.utm_campaign, 'x'.repeat(60));
  assert.deepEqual(accesses, []);
});

test('the two shared links keep a distinct fixed referral beside the same campaign', async () => {
  for (const host of ['02ai.ee', 'tehisarukoolitus.ee']) {
    const accesses = [];
    const entry = visit(offer + '?utm_medium=ristviide&utm_campaign=tehisaru-kord&utm_source=' + host + '#vorm', accesses);
    const tools = 'õ'.repeat(116) + 'LÕPP';
    const summary = await entry.submit({ tools });
    assert.ok(summary.includes('Tööriistad: ' + tools + ' · Leht: tehisaru-kasutamise-kord'));
    assert.ok(summary.endsWith(' · Ristviide: ' + host + ' · Kampaania: tehisaru-kord'));
    assert.equal(entry.events.at(-1).params.utm_source, host);
    assert.deepEqual(accesses, []);
  }
});

test('missing, unrelated, duplicate or additional tags never imply a known referral', async () => {
  const valid = 'utm_source=02ai.ee&utm_medium=ristviide&utm_campaign=tehisaru-kord';
  for (const tags of [
    '', 'utm_campaign=tehisaru-kord', valid.slice(valid.indexOf('&') + 1),
    valid.replace('&utm_medium=ristviide', ''), valid.replace('&utm_campaign=tehisaru-kord', ''),
    valid.replace('02ai.ee', 'unknown.example'), valid.replace('ristviide', 'cpc'),
    valid.replace('tehisaru-kord', 'muu-kord'),
    ...valid.split('&').map(tag => valid + '&' + tag),
    valid + '&utm_source=tehisarukoolitus.ee', valid + '&utm_content=unknown',
    valid + '&utm_term=unknown', valid + '&fbclid=discard'
  ]) {
    const page = visit(offer + '?' + tags, [], 'https://02ai.ee/teenused/');
    const summary = await page.submit();
    assert.doesNotMatch(summary, /Ristviide:|unknown|discard/, tags);
    if (tags.includes('muu-kord')) assert.match(summary, /Kampaania: muu-kord$/);
  }
});

test('uncertain inquiry keeps an exact referral in the attempted request only', async () => {
  for (const host of ['02ai.ee', 'tehisarukoolitus.ee', 'unknown.example']) {
    const page = visit(offer + '?utm_medium=ristviide&utm_campaign=tehisaru-kord&utm_source=' + host);
    const attempted = await page.submit({ interrupted: true, tools: 'Proov' });
    assert.match(attempted, /Tööriistad: Proov/);
    if (host === 'unknown.example') assert.doesNotMatch(attempted, /Ristviide:|unknown.example/);
    else assert.ok(attempted.split(' · ').includes('Ristviide: ' + host));
  }
});

test('only the eleven known link shapes match, including when a reply is lost', async () => {
  const links = [
    ['02ai.ee', 'tehisaru-kord', '', '02ai.ee'],
    ['02ai.ee', 'tehisaru-kord', 'naidis_pdf', '02ai.ee (korra näidis, PDF)'],
    ['02ai.ee', 'tehisaru-kord', 'naidis_veeb', '02ai.ee (korra näidis, HTML)'],
    ['02ai.ee', 'omanik-kord', '', '02ai.ee (omaniku leht)'],
    ['02ai.ee', 'tegevjuht-kord', '', '02ai.ee (tegevjuhi leht)'],
    ['02ai.ee', 'osakonnajuht-kord', '', '02ai.ee (osakonnajuhi leht)'],
    ['02ai.ee', 'juhtimine-kord', '', '02ai.ee (juhtimise leht)'],
    ['02ai.ee', 'tervishoid-kord', '', '02ai.ee (tervishoiu leht)'],
    ['tehisarukoolitus.ee', 'tehisaru-kord', '', 'tehisarukoolitus.ee'],
    ['tehisarukoolitus.ee', 'tehisaru-kord', 'blokk', 'tehisarukoolitus.ee (võrdlus)'],
    ['teekaart.ee', 'tehisaru-kord', 'lause', 'teekaart.ee']
  ];
  const values = i => new Set(links.map(row => row[i]));
  for (const host of values(0)) for (const campaign of values(1)) for (const content of values(2)) {
    const tags = new URLSearchParams({ utm_medium: 'ristviide', utm_source: host, utm_campaign: campaign });
    if (content) tags.set('utm_content', content);
    const expected = links.find(([h, c, t]) => h === host && c === campaign && t === content)?.[3];
    for (const interrupted of [false, true]) {
      const entry = visit(offer + '?' + tags);
      const body = await entry.submit({ interrupted, tools: 'Proov', question: 'PRIVAATNE küsimus?' });
      assert.ok(body.includes('Soov: PRIVAATNE küsimus?'));
      assert.ok(body.indexOf('Soov:') < body.indexOf('Tööriistad:'));
      assert.doesNotMatch(JSON.stringify(entry.events), /PRIVAATNE/);
      assert.match(body, /Tööriistad: Proov/);
      assert.ok(body.endsWith('Kampaania: ' + campaign));
      const labels = body.split(/ · |\n/).filter(s => s.startsWith('Ristviide:'));
      assert.deepEqual(labels, expected ? ['Ristviide: ' + expected] : [], String(tags));
    }
    if (expected && content) {
      for (const extra of ['utm_content=' + content, 'utm_source=' + host, 'utm_term=extra']) {
        assert.doesNotMatch(await visit(offer + '?' + tags + '&' + extra).submit(), /Ristviide:/);
      }
    }
  }
});

test('an optional question, company size and role are never invented or sent to analytics', async () => {
  for (const interrupted of [false, true]) {
    const page = visit(offer);
    const form = page.html.match(/<form[^>]*id="lead-form"[^>]*>([\s\S]*?)<\/form>/)[1];
    for (const key of ['question', 'role', 'employees', 'tools']) {
      const field = form.match(new RegExp('<(?:input|textarea|select)[^>]*name="' + key + '"[^>]*>'))[0];
      assert.doesNotMatch(field, /required|maxlength/);
      assert.ok(form.includes('for="' + key + '"'));
    }
    assert.ok(form.indexOf('name="question"') < form.indexOf('name="tools"'));
    assert.match(form, /aria-describedby="question-help summary-limit"/);
    assert.match(form, /id="summary-limit">[^<]*600/);
    const body = await page.submit({ interrupted, minimal: true });
    assert.doesNotMatch(body, /Soov:|Töötajaid:|Roll:/);
    assert.doesNotMatch(JSON.stringify(page.events), /company_size/);
  }
});
