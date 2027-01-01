import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('../dist/tehisaru-kasutamise-kord/index.html', import.meta.url), 'utf8');
test('Kliendikirja näidet saab lugeda enne vormi, ka ilma JavaScriptita', () => {
  const article = html.split('<main>')[1].split('<form')[0];
  assert.match(article, /id="naide"[^>]*>Kas töötaja võib kliendikirja/);
  assert.match(article, /Kiri jääb kliendisüsteemi/);
  assert.match(article, /Ära luba muudatust ega kinnita soodustust/);
  assert.match(article, /Teenindaja kontrollib tellimust ja lepingut/);
});

test('Koolitused on nii tulemuste loetelus kui ka teenuse andmetes', () => {
  const graph = JSON.parse(html.match(/<script[^>]+application\/ld\+json[^>]*>(.*?)<\/script>/s)[1])['@graph'];
  const service = graph.find(n => n['@type'] === 'Service');
  assert.match(html, /<li>tunnine teavitus töötajatele ja kaks koolitust meeskonnale/);
  assert.match(service.description, /tunnine teavitus töötajatele, kaks koolitust/);
  assert.equal(Number(service.offers.price), 2900);
  assert.equal(service.offers.priceSpecification.valueAddedTaxIncluded, false);
  assert.match(html, /2 900 € \+ käibemaks/);
});

test('Kliendikirja näide avaneb samal lehel, pakkumise nupp viib vormi', () => {
  const intro = html.split('<main>')[1].split('id="naide"')[0];
  assert.match(intro, /href="#naide"[^>]*data-track-label="tehisaru_kliendikirja_naide"[^>]*>Vaata kliendikirja näidet</);
  assert.match(intro, /href="#vorm"[^>]*data-track-label="tehisaru_hero_naidis"/);
  assert.ok(html.indexOf('id="naide"') < html.indexOf('id="vorm"'));
});

test('Avalikus profiilis on sama hind, maht ja tähtaeg nagu teenuselehel', () => {
  const profile = JSON.parse(readFileSync(new URL('../dist/site-profile.json', import.meta.url), 'utf8'));
  const graph = JSON.parse(html.match(/<script[^>]+application\/ld\+json[^>]*>(.*?)<\/script>/s)[1])['@graph'];
  const service = graph.find(n => n['@type'] === 'Service');
  const offers = profile.offers.filter(o => o.name === service.name);
  assert.equal(offers.length, 1);
  const [offer] = offers;
  assert.equal(offer.price_eur, Number(service.offers.price));
  assert.equal(offer.vat, 'not included');
  assert.match(offer.delivery, /Kord ja register valmivad kuni 10 tööpäevaga/);
  assert.match(offer.delivery, /kaks koolitust meeskonnale/);
});
