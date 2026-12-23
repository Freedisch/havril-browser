import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveNavigationInput } from './navigation';

test('normalizes explicit and inferred web addresses', () => {
  assert.equal(resolveNavigationInput('https://example.com/docs'), 'https://example.com/docs');
  assert.equal(resolveNavigationInput('example.com/docs'), 'https://example.com/docs');
  assert.equal(resolveNavigationInput('localhost:43123/ready'), 'http://localhost:43123/ready');
  assert.equal(resolveNavigationInput('127.0.0.1:43123/ready'), 'http://127.0.0.1:43123/ready');
});

test('routes words and phrases to web search', () => {
  assert.equal(resolveNavigationInput('youtube'), 'https://www.google.com/search?q=youtube');
  assert.equal(resolveNavigationInput('arc browser alternatives'), 'https://www.google.com/search?q=arc%20browser%20alternatives');
  assert.equal(resolveNavigationInput('   '), undefined);
});
