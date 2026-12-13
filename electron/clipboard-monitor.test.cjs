const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createClipboardMonitor } = require('./clipboard-monitor.cjs');

function png(width = 10, height = 10, extra = 'a') {
  const header = Buffer.alloc(24);
  header.writeUInt32BE(0x89504e47, 0);
  header.writeUInt32BE(width, 16);
  header.writeUInt32BE(height, 20);
  return Buffer.concat([header, Buffer.from(extra)]);
}

function fakeClipboard(state) {
  return {
    readText: async () => state.text,
    has: async () => state.image !== null,
    read: async () =>
      state.image === null
        ? []
        : [
            {
              types: ['image/png'],
              getType: async () => ({
                size: state.size ?? state.image.length,
                arrayBuffer: async () =>
                  state.image.buffer.slice(state.image.byteOffset, state.image.byteOffset + state.image.length)
              })
            }
          ]
  };
}

test('prioritizes text, then emits changed images only once', async () => {
  const state = { text: 'initial', image: null };
  const events = [];
  const monitor = createClipboardMonitor(
    fakeClipboard(state),
    value => events.push(['text', value]),
    value => events.push(['image', value])
  );
  await monitor.initialize();
  state.text = '';
  state.image = png(10, 10, 'first');
  await monitor.poll();
  assert.deepEqual(events, [['text', '']]);
  await monitor.poll();
  await monitor.poll();
  assert.equal(events.length, 2);
  assert.equal(events[1][1], `data:image/png;base64,${state.image.toString('base64')}`);

  state.image = png(10, 10, 'second');
  await monitor.poll();
  assert.equal(events.length, 3);
  state.image = null;
  await monitor.poll();
  assert.deepEqual(events[3], ['image', null]);
});

test('ignores the initial image and skips oversized images', async () => {
  const state = { text: '', image: png(10, 10, 'initial') };
  const events = [];
  const monitor = createClipboardMonitor(fakeClipboard(state), () => {}, value => events.push(value));
  await monitor.initialize();
  await monitor.poll();
  assert.deepEqual(events, []);

  state.image = png(3840, 2160);
  await monitor.poll();
  assert.deepEqual(events, [null]);
  state.image = png(1920, 1080);
  await monitor.poll();
  assert.match(events[1], /^data:image\/png;base64,/);
  state.image = png(10, 10, 'large');
  state.size = 5 * 1024 * 1024 + 1;
  await monitor.poll();
  assert.equal(events[2], null);
});
