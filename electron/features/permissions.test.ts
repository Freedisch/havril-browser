import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import type { Session, WebContents } from 'electron';
import { PermissionPrompts } from './permissions';

type Handler = NonNullable<Parameters<Session['setPermissionRequestHandler']>[0]>;
type Check = NonNullable<Parameters<Session['setPermissionCheckHandler']>[0]>;

function setup() {
  let request!: Handler;
  let check!: Check;
  let now = 0;
  let focused: WebContents | undefined;
  let changes = 0;
  const prompts = new PermissionPrompts(() => { changes++; }, () => focused, () => now);
  prompts.attach({
    setPermissionRequestHandler: (handler: Handler) => { request = handler; },
    setPermissionCheckHandler: (handler: Check) => { check = handler; }
  } as Session, 'space');

  function page() {
    const events = new EventEmitter();
    const contents = Object.assign(events, {
      isFocused: () => focused === contents,
      isDestroyed: () => false
    }) as unknown as WebContents;
    prompts.watchPage(contents);
    return {
      contents, events,
      focus() {
        focused?.emit('blur');
        focused = contents;
        events.emit('focus');
      },
      click() { events.emit('before-mouse-event', {}, { type: 'mouseDown', button: 'left' }); },
      ask(permission: Parameters<Handler>[1], isMainFrame = true, requestingUrl = 'https://site.test/path') {
        const answers: boolean[] = [];
        request(contents, permission, answer => answers.push(answer), { isMainFrame, requestingUrl });
        return answers;
      }
    };
  }
  const first = page();
  first.focus();
  return { prompts, first, second: page(), check, changes: () => changes, advance: (ms: number) => { now += ms; } };
}

test('page load, focus, ordinary typing and native paste do not open the sidebar or grant site access', () => {
  const { first, prompts, changes, check } = setup();
  first.events.emit('before-mouse-event', {}, { type: 'mouseMove' });
  for (const permission of ['persistent-storage', 'geolocation', 'geolocation-approximate', 'clipboard-read',
    'deprecated-sync-clipboard-read', 'clipboard-sanitized-write'] as const) {
    assert.equal(check(first.contents, permission, 'https://site.test', { isMainFrame: true }), false);
    assert.deepEqual(first.ask(permission), [false]);
  }
  first.click();
  assert.deepEqual(first.ask('persistent-storage'), [false]);
  first.events.emit('before-input-event', {}, { type: 'keyDown', key: 'v', meta: true });
  assert.deepEqual(first.ask('clipboard-read'), [false]);
  first.click();
  first.events.emit('before-input-event', {}, { type: 'keyDown', key: 'a' });
  assert.deepEqual(first.ask('geolocation'), [false]);
  assert.equal(prompts.current, undefined);
  assert.equal(changes(), 0);
});

test('only the focused page can enter ordinary fullscreen, without a sidebar prompt or automatic access', () => {
  const { first, second, check, changes } = setup();
  const origin = 'https://player.test';
  const frame = { isMainFrame: false };
  assert.equal(check(first.contents, 'fullscreen', origin, frame), true);
  first.click();
  assert.deepEqual(first.ask('fullscreen'), [true]);
  assert.deepEqual(first.ask('clipboard-read'), [false]);
  assert.deepEqual(first.ask('fullscreen', false, origin), [true]);
  assert.deepEqual(first.ask('fullscreen', true, 'data:text/html,opaque'), [false]);
  assert.equal(check(first.contents, 'automatic-fullscreen', origin, frame), false);
  assert.deepEqual(first.ask('automatic-fullscreen'), [false]);
  second.focus();
  assert.equal(check(first.contents, 'fullscreen', origin, frame), false);
  assert.deepEqual(first.ask('fullscreen'), [false]);
  assert.equal(check(null, 'fullscreen', origin, frame), false);
  assert.equal(changes(), 0);
});

test('one click allows a sanitized copy, never an automatic clipboard read', () => {
  const { first, prompts } = setup();
  first.click();
  assert.deepEqual(first.ask('clipboard-sanitized-write'), [true]);
  assert.deepEqual(first.ask('clipboard-read'), [false]);
  assert.equal(prompts.current, undefined);
});

test('an explicit request is answered once, even when clicking the sidebar blurs the page', () => {
  const { first, prompts, check } = setup();
  for (const permission of ['clipboard-read', 'geolocation', 'geolocation-approximate'] as const) {
    first.events.emit('before-input-event', {}, { type: 'keyDown', key: 'Enter' });
    const answers = first.ask(permission);
    const prompt = prompts.current!;
    assert.equal(prompt.origin, 'https://site.test');
    assert.equal(prompt.permission, permission);
    assert.deepEqual(answers, []);
    first.events.emit('blur');
    prompts.respond(prompt.id, true);
    prompts.respond(prompt.id, false);
    assert.deepEqual(answers, [true]);
    assert.deepEqual(first.ask(permission), [false]);
    assert.equal(check(first.contents, permission, prompt.origin, { isMainFrame: true }), false);
  }
});

test('a gesture expires and cannot be borrowed by another page, a subframe or a replacement document', () => {
  const { first, second, advance } = setup();
  first.click();
  assert.deepEqual(second.ask('geolocation'), [false]);
  assert.deepEqual(first.ask('clipboard-sanitized-write', false), [false]);
  assert.deepEqual(first.ask('geolocation', true, 'data:text/plain,opaque'), [false]);
  advance(2000);
  assert.deepEqual(first.ask('geolocation'), [false]);
  first.click();
  first.events.emit('did-navigate');
  assert.deepEqual(first.ask('clipboard-read'), [false]);
  first.click();
  second.focus();
  first.focus();
  assert.deepEqual(first.ask('geolocation'), [false]);
});

test('unrelated, overlapping and background requests cannot displace a visible question', () => {
  const { first, second, prompts, changes } = setup();
  first.click();
  const answers = first.ask('geolocation');
  const prompt = prompts.current!;
  assert.deepEqual(second.ask('media'), [false]);
  assert.deepEqual(first.ask('persistent-storage'), [false]);
  assert.deepEqual(first.ask('media'), [false]);
  prompts.denyFrom('another-space');
  assert.equal(changes(), 1);
  assert.equal(prompts.current, prompt);
  prompts.respond(prompt.id, false);
  assert.deepEqual(answers, [false]);
  assert.deepEqual(first.ask('geolocation'), [false]);
});

test('switching pages, navigating, losing the renderer or deleting the Space cancels the original request', () => {
  for (const reason of ['switch', 'did-start-navigation', 'destroyed', 'render-process-gone', 'delete']) {
    const { first, second, prompts } = setup();
    const answers = first.ask('media');
    const id = prompts.current!.id;
    first.events.emit('did-start-navigation', { isMainFrame: false, isSameDocument: false });
    first.events.emit('did-start-navigation', { isMainFrame: true, isSameDocument: true });
    assert.equal(prompts.current?.id, id);
    if (reason === 'switch') second.focus();
    else if (reason === 'delete') prompts.denyFrom('space');
    else first.events.emit(reason, { isMainFrame: true, isSameDocument: false });
    assert.equal(prompts.current, undefined);
    prompts.respond(id, true);
    assert.deepEqual(answers, [false]);
  }
});

test('a page may be in a call from when the user allows the camera or microphone until it navigates', () => {
  const { first, second, prompts } = setup();
  first.ask('media');
  assert.equal(prompts.mayBeInCall(first.contents), false);
  prompts.respond(prompts.current!.id, false);
  assert.equal(prompts.mayBeInCall(first.contents), false);
  first.ask('media');
  prompts.respond(prompts.current!.id, true);
  assert.deepEqual([first, second].map(({ contents }) => prompts.mayBeInCall(contents)), [true, false]);
  first.events.emit('did-navigate');
  assert.equal(prompts.mayBeInCall(first.contents), false);
});
