// Three players building over each other on a mobile link, each shown his own work before the host has
// answered (0.5.03; see fight in tools/networld.mjs).
// Run with: node --test
import test from 'node:test';
import { fight } from '../tools/networld.mjs';

test('three players fighting over the same few tiles on a mobile link: no copy ever drifts, and all end with the host\'s game', () => {
  fight('a mobile link', (rnd) => () => 50 + rnd() * 120 + (rnd() < 0.02 ? 300 : 0), ['mallcop', 'eightyproof']);
});
