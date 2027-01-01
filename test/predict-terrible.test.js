// Three players building over each other on a terrible link, each shown his own work before the host has
// answered (0.5.03; see fight in tools/networld.mjs).
// Run with: node --test
import test from 'node:test';
import { fight } from '../tools/networld.mjs';

test('three players fighting over the same few tiles on a terrible link: no copy ever drifts, and all end with the host\'s game', () => {
  fight('a terrible link', (rnd) => () => 200 + rnd() * 500 + (rnd() < 0.03 ? 1500 : 0));
});
