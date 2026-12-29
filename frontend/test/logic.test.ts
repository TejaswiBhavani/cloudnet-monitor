import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { MapLink, MapNode } from '../src/api';
import { layout } from '../src/components/layout';
import { ago, availability, bits, duration, metric } from '../src/format';

describe('format', () => {
  it('scales bits', () => {
    assert.equal(bits(950), '950 bps');
    assert.equal(bits(1_500_000), '1.5 Mbps');
    assert.equal(bits(321_280_000), '321 Mbps');
    assert.equal(bits(null), 'No data');
  });
  it('writes metrics with their unit', () => {
    assert.equal(metric(42.34, '%'), '42.3%');
    assert.equal(metric(260.4, 'ms'), '260 ms');
    assert.equal(metric(0, '/s'), '0/s');
    assert.equal(metric(undefined, '%'), 'No data');
  });
  it('writes durations', () => {
    assert.equal(duration(45), '45 s');
    assert.equal(duration(3 * 3600 + 120), '3 h 2 min');
    assert.equal(duration(5 * 86400), '5 days');
    assert.equal(ago(1000, 2000), 'just now');
  });
  it('never rounds an outage up to 100%', () => {
    assert.equal(availability(99.999), '99.99%');
    assert.equal(availability(100), '100%');
  });
});

describe('map layout', () => {
  const node = (id: string) => ({ id, name: id }) as MapNode;
  const link = (source: string, target: string) => ({ source, target, up: true }) as MapLink;
  it('puts devices further right the more hops away they are', () => {
    const { placed, paths } = layout({ nodes: ['a', 'b', 'c'].map(node), links: [link('a', 'b'), link('b', 'c')] });
    const x = Object.fromEntries(placed.map((p) => [p.node.id, p.x]));
    assert.ok(x.a < x.b);
    assert.ok(x.b < x.c);
    assert.equal(paths.length, 2);
  });
  it('shows separate networks without overlap, and copes with none', () => {
    const { placed } = layout({ nodes: ['a', 'b', 'c'].map(node), links: [link('a', 'b')] });
    assert.equal(placed.length, 3);
    assert.equal(new Set(placed.map((p) => `${p.x},${p.y}`)).size, 3);
    assert.deepEqual(layout({ nodes: [], links: [] }).placed, []);
  });
});
