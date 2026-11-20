import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import { makeBootstrap } from './build.mjs';

const flush = () => new Promise(resolve => setImmediate(resolve));

function harness({ sceneFetch } = {}) {
  const messages = [], mounted = [], updated = [], disposed = [], timers = [], clearedTimers = [];
  const listeners = new Map();
  const scene = page => ({ schema: 'apmm.ui-scene', schema_version: 1, id: 'scene-' + page, preview_page: page });
  const index = {
    schema: 'apmm.ui-preview-index', version: 1,
    pages: ['Home', 'Hero'].map(id => ({ id, sceneId: 'scene-' + id })),
    scenes: ['Home', 'Hero'].flatMap(page => ['official', 'player'].map(kind => ({
      id: 'scene-' + page, kind, page, path: 'scenes/' + kind + '/' + page + '.json',
    }))),
    resources: { official: {}, player: {} }, playerAssets: {},
  };
  for (const kind of ['official', 'player']) for (const page of ['Home', 'Hero']) {
    index.resources[kind]['scene-' + page] = {
      image: { logicalPath: 'assets/' + page + '.png', path: 'objects/' + kind + '-' + page },
    };
  }
  const parent = { postMessage: message => messages.push(message) };
  const context = {
    parent, window: {}, document: { getElementById: () => ({ textContent: '' }) },
    crypto: { randomUUID: () => 'frame-nonce' }, URL, Uint8Array, structuredClone,
    location: { href: 'apmm-preview://localhost/install-id/viewer/index.html' },
    setTimeout: callback => { const id = timers.length + 1; timers.push({ id, callback }); return id; },
    clearTimeout: id => clearedTimers.push(id),
    addEventListener: (type, callback) => listeners.set(type, callback),
    fetch: async relative => ({ json: async () => relative.includes('preview-index') ? index : (sceneFetch ? sceneFetch(relative) : scene(relative.includes('Hero') ? 'Hero' : 'Home')) }),
    APMMModViewer: {
      mount: (host, session, options) => {
        mounted.push({ session, options });
        return { update: value => updated.push(value), dispose: () => disposed.push(true), getView: () => ({ zoom: 1 }) };
      },
    },
  };
  vm.runInNewContext(makeBootstrap(), context);
  const send = data => listeners.get('message')({ source: parent, data: {
    protocol: 'apmm.ui-preview', version: 1, nonce: 'frame-nonce', ...data,
  } });
  return { messages, mounted, updated, disposed, send, listeners, parent, scene, timers, clearedTimers };
}

test('loads player scenes locally inside the iframe and sends matching page state', async () => {
  const h = harness();
  await flush();
  assert.equal(h.messages[0].type, 'ready');
  h.send({ type: 'init', mode: 'player', page: 'Home' });
  await flush();
  const first = h.mounted[0];
  assert.equal(first.session.schema, 'apmm.mod-preview');
  assert.equal(first.session.schema_version, 1);
  assert.equal(first.session.assetUrl('assets/Home.png'), 'apmm-preview://localhost/install-id/objects/player-Home');

  const hero = await first.options.loadPage('Hero', { page: 'Hero' });
  assert.equal(hero.scene.preview_page, 'Hero');
  assert.equal(hero.assetUrl('assets/Hero.png'), 'apmm-preview://localhost/install-id/objects/player-Hero');
  assert.equal(h.messages.filter(row => row.type === 'load-page').length, 0);
  first.options.onState({ page: 'Hero' });
  const state = h.messages.at(-1);
  assert.equal(state.type, 'state');
  assert.equal(state.page, 'Hero');
  assert.equal(state.viewState.zoom, 1);
});

test('remounts when scene kind changes and resolves nonce scoped Mod page requests', async () => {
  const h = harness();
  await flush();
  h.send({ type: 'init', mode: 'player', page: 'Home' });
  await flush();
  h.send({ type: 'update', mode: 'mod', page: 'Home', session: {
    schema: 'apmm.mod-preview', schema_version: 1, id: 'mod-home', scene: h.scene('Home'),
    overrides: {}, observations: [], inventory: [],
  } });
  await flush();
  assert.equal(h.disposed.length, 1);
  const current = h.mounted.at(-1);
  assert.equal(current.session.assetUrl('assets/Home.png'), 'apmm-preview://localhost/install-id/objects/official-Home');
  const loading = current.options.loadPage('Hero', { page: 'Hero' });
  const request = h.messages.at(-1);
  assert.equal(request.type, 'load-page');
  h.send({ type: 'page-session', page: 'Hero', requestId: request.requestId, session: {
    schema: 'apmm.mod-preview', schema_version: 1, id: 'mod-hero', scene: h.scene('Hero'),
    overrides: {}, observations: [], inventory: [],
  }, assetMap: { 'session-assets/custom.png': 'apmm-preview://localhost/install-id/sessions/one/custom.png' } });
  const loaded = await loading;
  assert.equal(loaded.scene.preview_page, 'Hero');
  assert.equal(loaded.assetUrl('session-assets/custom.png'), 'apmm-preview://localhost/install-id/sessions/one/custom.png');
  assert.equal(h.clearedTimers.length, 1);
});

test('releases the active viewer and pending navigation timer before showing a bootstrap failure', async () => {
  const h = harness();
  await flush();
  h.send({ type: 'init', mode: 'mod', page: 'Home' });
  await flush();
  const loading = h.mounted[0].options.loadPage('Hero', { page: 'Hero' });
  const rejected = assert.rejects(loading, /场景数据/);
  h.send({ type: 'update', mode: 'mod', page: 'Home', session: { scene: null } });
  await flush();
  assert.equal(h.disposed.length, 1);
  assert.equal(h.clearedTimers.length, 1);
  assert.equal(h.messages.at(-1).type, 'error');
  await rejected;
});

test('ignores messages from a different source or nonce', async () => {
  const h = harness();
  await flush();
  h.send({ type: 'init', nonce: 'other-nonce', mode: 'player', page: 'Home' });
  h.listeners.get('message')({ source: {}, data: {
    protocol: 'apmm.ui-preview', version: 1, nonce: 'frame-nonce', type: 'init', mode: 'player', page: 'Home',
  } });
  await flush();
  assert.equal(h.mounted.length, 0);
});

test('remounts only for an explicit target view while ordinary same-page source updates retain the canvas', async () => {
  const h = harness();
  await flush();
  h.send({ type: 'init', mode: 'mod', page: 'Home' });
  await flush();
  h.send({ type: 'update', mode: 'mod', page: 'Home' });
  await flush();
  assert.equal(h.disposed.length, 0);
  assert.equal(h.updated.length, 1);
  h.send({ type: 'update', mode: 'mod', page: 'Home', viewState: { state: { page: 'Home', canonical: 'target' } } });
  await flush();
  assert.equal(h.disposed.length, 1);
  assert.equal(h.mounted.length, 2);
  assert.equal(h.mounted.at(-1).options.view.state.canonical, 'target');
});

function deferred() {
  let resolve, reject;
  const promise = new Promise((accept, fail) => { resolve = accept; reject = fail; });
  return { promise, resolve, reject };
}

test('ignores a slow obsolete player page after the newer page has mounted', async () => {
  const home = deferred(), hero = deferred();
  const h = harness({ sceneFetch: relative => relative.includes('Hero') ? hero.promise : home.promise });
  await flush();
  h.send({ type: 'init', mode: 'player', page: 'Home' });
  await flush();
  h.send({ type: 'update', mode: 'player', page: 'Hero' });
  await flush();
  hero.resolve(h.scene('Hero'));
  await flush();
  home.resolve(h.scene('Home'));
  await flush();
  assert.equal(h.mounted.length, 1);
  assert.equal(h.mounted.at(-1).session.scene.preview_page, 'Hero');
  assert.equal(h.disposed.length, 0);
});

test('ignores obsolete player fetch failures after the newer page has mounted', async () => {
  const home = deferred(), hero = deferred();
  const h = harness({ sceneFetch: relative => relative.includes('Hero') ? hero.promise : home.promise });
  await flush();
  h.send({ type: 'init', mode: 'player', page: 'Home' });
  await flush();
  h.send({ type: 'update', mode: 'player', page: 'Hero' });
  await flush();
  hero.resolve(h.scene('Hero'));
  await flush();
  home.reject(new Error('obsolete Home fetch failed'));
  await flush();
  assert.equal(h.mounted.at(-1).session.scene.preview_page, 'Hero');
  assert.equal(h.disposed.length, 0);
  assert.equal(h.messages.filter(message => message.type === 'error').length, 0);
});
