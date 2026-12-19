import test from 'node:test';
import assert from 'node:assert/strict';
import { splitVersion, versionHtml, cacheControl } from '../server/assets.js';

test('splitVersion strips the /v/<id> prefix', () => {
  assert.deepEqual(splitVersion('/v/5b75d23/js/app.js'), { rel: '/js/app.js', version: '5b75d23' });
  assert.deepEqual(splitVersion('/js/app.js'), { rel: '/js/app.js', version: null });
  assert.deepEqual(splitVersion('/v/'), { rel: '/v/', version: null });
  assert.deepEqual(splitVersion('/video.mp4'), { rel: '/video.mp4', version: null });
});

test('versionHtml rewrites only stylesheet and script paths', () => {
  const html = [
    '<link rel="manifest" href="/manifest.webmanifest">',
    '<link rel="stylesheet" href="/css/app.css">',
    '<script type="module" src="/js/app.js"></script>',
    '<img src="/icons/icon.svg" alt="">',
    '<a href="#/live">Live</a>',
  ].join('\n');
  const out = versionHtml(html, 'abc1234');
  assert.match(out, /href="\/v\/abc1234\/css\/app\.css"/);
  assert.match(out, /src="\/v\/abc1234\/js\/app\.js"/);
  assert.match(out, /href="\/manifest\.webmanifest"/);
  assert.match(out, /src="\/icons\/icon\.svg"/);
  assert.match(out, /href="#\/live"/);
});

test('only the current version is cached for long', () => {
  assert.equal(cacheControl('.js', 'abc', 'abc'), 'public, max-age=31536000, immutable');
  assert.equal(cacheControl('.js', 'old', 'abc'), 'no-cache');
  assert.equal(cacheControl('.js', null, 'abc'), 'no-cache');
  assert.equal(cacheControl('.png', null, 'abc'), 'public, max-age=86400');
});
