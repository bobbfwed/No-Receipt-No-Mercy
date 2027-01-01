// Three players building over each other on a steady link, each shown his own work before the host has
// answered (0.5.03; see fight in tools/networld.mjs).
// Run with: node --test
import test from 'node:test';
import { fight } from '../tools/networld.mjs';

test('three players fighting over the same few tiles on a steady link: no copy ever drifts, and all end with the host\'s game', () => {
  fight('a steady link', () => () => 60);
});
