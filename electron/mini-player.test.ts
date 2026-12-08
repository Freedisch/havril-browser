import assert from 'node:assert/strict';
import test from 'node:test';
import { parseMiniPlayerEnabled, rankVideoCandidates, type VideoCandidateMetrics } from './mini-player';

test('automatic mini-player defaults on and honors an explicit disabled preference', () => {
  assert.equal(parseMiniPlayerEnabled(undefined), true);
  assert.equal(parseMiniPlayerEnabled('true'), true);
  assert.equal(parseMiniPlayerEnabled('false'), false);
});

test('ranks an existing PiP element first, then the largest visible video', () => {
  const candidates: Array<VideoCandidateMetrics & { id: string }> = [
    { id: 'audible-ad', visibleArea: 20_000, width: 200, height: 100, audible: true, active: false },
    { id: 'main-video', visibleArea: 400_000, width: 800, height: 500, audible: false, active: false },
    { id: 'existing-pip', visibleArea: 10_000, width: 160, height: 90, audible: true, active: true }
  ];

  assert.deepEqual(rankVideoCandidates(candidates).map((candidate) => candidate.id), ['existing-pip', 'main-video', 'audible-ad']);
});

test('does not mutate the caller candidate order', () => {
  const candidates: Array<VideoCandidateMetrics & { id: string }> = [
    { id: 'small', visibleArea: 10_000, width: 125, height: 80, audible: false, active: false },
    { id: 'large', visibleArea: 100_000, width: 400, height: 250, audible: true, active: false }
  ];

  rankVideoCandidates(candidates);
  assert.deepEqual(candidates.map((candidate) => candidate.id), ['small', 'large']);
});
