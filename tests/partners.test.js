/**
 * tests/partners.test.js
 * Unit tests for the partners lookup (src/partners.js) on a hand-built usage file.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { findPartners, findKey } from '../src/partners.js';

const data = {
  Sneasler:   { usage: 0.30, count: 1000, Teammates: { Kingambit: 280, Rillaboom: 260, Incineroar: 220, 'Charizard-Mega-Y': 140 } },
  Rillaboom:  { usage: 0.29, count: 900,  Teammates: { Incineroar: 450, Sneasler: 240, Kingambit: 90, Charizard: 30 } },
  Kingambit:  { usage: 0.19, count: 600,  Teammates: { Sneasler: 290 } },
  Incineroar: { usage: 0.27, count: 800,  Teammates: {} },
  'Charizard-Mega-Y': { usage: 0.13, count: 400, Teammates: { Sneasler: 130 } },
  Charizard:  { usage: 0.01, count: 30, Teammates: { Rillaboom: 30 } },
  'Indeedee-F': { usage: 0.18, count: 500 },
};
const baseOf = n => n.split('-')[0];

describe('findKey', () => {
  it('matches names ignoring case and punctuation', () => {
    assert.equal(findKey(data, 'sneasler'), 'Sneasler');
    assert.equal(findKey(data, 'Indeedee F'), 'Indeedee-F');
    assert.equal(findKey(data, 'charizard mega y'), 'Charizard-Mega-Y');
    assert.equal(findKey(data, 'Fakemon'), null);
  });
});

describe('findPartners — one Pokémon', () => {
  const r = findPartners(data, ['Sneasler'], { baseOf });
  it('lists teammates by the share of its sets that had them', () => {
    assert.equal(r.method, 'single');
    assert.deepEqual(r.partners.map(p => [p.name, p.withEach.Sneasler]), [
      ['Kingambit', 28], ['Rillaboom', 26], ['Incineroar', 22], ['Charizard-Mega-Y', 14],
    ]);
    assert.equal(r.partners[0].usagePct, 19);
    assert.deepEqual(r.core, [{ name: 'Sneasler', usagePct: 30, count: 1000 }]);
  });
  it('respects --top', () => {
    assert.equal(findPartners(data, ['Sneasler'], { top: 2 }).partners.length, 2);
  });
});

describe('findPartners — several Pokémon', () => {
  const r = findPartners(data, ['Sneasler', 'Rillaboom'], { baseOf });
  it('ranks by the average pairwise rate, partners in every top 10 first', () => {
    assert.equal(r.method, 'pairwise-average');
    assert.deepEqual(r.partners.map(p => p.name), ['Incineroar', 'Kingambit', 'Charizard-Mega-Y', 'Charizard']);
    assert.deepEqual(r.partners[0].withEach, { Sneasler: 22, Rillaboom: 50 });
    assert.equal(r.partners[0].avgPct, 36);
  });
  it('marks a partner outside one member\'s top 10 as unknown, not zero', () => {
    const zard = r.partners.find(p => p.name === 'Charizard-Mega-Y');
    assert.equal(zard.withEach.Rillaboom, null);
    assert.equal(zard.inEveryTop10, false);
  });
  it('never suggests a core member or another forme of one', () => {
    assert.ok(!r.partners.some(p => ['Sneasler', 'Rillaboom'].includes(p.name)));
    const withZard = findPartners(data, ['Rillaboom', 'Charizard-Mega-Y'], { baseOf });
    assert.ok(!withZard.partners.some(p => p.name === 'Charizard'));
  });
  it('rejects two formes of one species', () => {
    assert.throws(() => findPartners(data, ['Charizard-Mega-Y', 'Charizard'], { baseOf }), /Species Clause/);
  });
});

describe('findPartners — gaps in the data', () => {
  it('reports names it cannot find and members without teammate data', () => {
    const r = findPartners(data, ['Sneasler', 'Fakemon', 'Indeedee-F'], { baseOf });
    assert.deepEqual(r.missing, ['Fakemon']);
    assert.deepEqual(r.noTeammates, ['Indeedee-F']);
    assert.equal(r.method, 'single');
    assert.equal(r.partners[0].name, 'Kingambit');
  });
  it('takes one to five Pokémon', () => {
    assert.throws(() => findPartners(data, []), /one to five/);
    assert.throws(() => findPartners(data, ['a', 'b', 'c', 'd', 'e', 'f']), /one to five/);
  });
});
