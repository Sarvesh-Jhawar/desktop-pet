const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

const MAX_ITEMS = 20;
const MAX_FILE_BYTES = 100 * 1024 * 1024;
const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp', '.svg']);
const DOCUMENT_EXTENSIONS = new Set([
  '.doc', '.docx', '.txt', '.md', '.rtf', '.xls', '.xlsx', '.csv', '.ppt', '.pptx'
]);
const SCREENSHOT_NAME = /^(screenshot|screen shot|snip|capture|clip)/i;

function categorize(fileName) {
  const ext = path.extname(fileName).toLowerCase();
  if (ext === '.pdf') return 'PDFs';
  if (IMAGE_EXTENSIONS.has(ext)) {
    return SCREENSHOT_NAME.test(path.basename(fileName, ext)) ? 'Screenshots' : 'Images';
  }
  if (DOCUMENT_EXTENSIONS.has(ext)) return 'Documents';
  return 'Temp';
}

function sanitizeFileName(name) {
  const cleaned = String(name || '').replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').trim();
  return cleaned || 'file';
}

async function exists(file) {
  try {
    await fs.access(file);
    return true;
  } catch {
    return false;
  }
}

async function uniquePath(directory, fileName) {
  const ext = path.extname(fileName);
  const base = path.basename(fileName, ext);
  let candidate = path.join(directory, fileName);
  for (let counter = 1; await exists(candidate); counter += 1) {
    candidate = path.join(directory, `${base} (${counter})${ext}`);
  }
  return candidate;
}

function createPocket(rootDirectory) {
  const indexFile = path.join(rootDirectory, 'index.json');
  let writeQueue = Promise.resolve();

  async function readIndex() {
    try {
      const parsed = JSON.parse(await fs.readFile(indexFile, 'utf8'));
      return Array.isArray(parsed) ? parsed : [];
    } catch (error) {
      if (error.code === 'ENOENT') return [];
      throw error;
    }
  }

  // Serializes read-modify-write cycles so rapid drops cannot overwrite each other.
  function mutate(change) {
    const run = writeQueue.then(async () => {
      await fs.mkdir(rootDirectory, { recursive: true });
      const items = await readIndex();
      const next = await change(items);
      await fs.writeFile(indexFile, JSON.stringify(next, null, 2), 'utf8');
      return next;
    });
    writeQueue = run.catch(() => undefined);
    return run;
  }

  async function trimToLimit(items) {
    const kept = items.slice(0, MAX_ITEMS);
    for (const dropped of items.slice(MAX_ITEMS)) {
      if (dropped.path) await fs.rm(dropped.path, { force: true });
    }
    return kept;
  }

  async function storeFile(category, fileName, write) {
    const directory = path.join(rootDirectory, category);
    await fs.mkdir(directory, { recursive: true });
    const target = await uniquePath(directory, sanitizeFileName(fileName));
    await write(target);
    return target;
  }

  async function list() {
    const items = await readIndex();
    const present = [];
    for (const item of items) {
      if (item.kind === 'link' || (item.path && await exists(item.path))) present.push(item);
    }
    return present;
  }

  async function addFiles(paths) {
    const added = [];
    const skipped = [];
    for (const source of paths) {
      try {
        const stat = await fs.stat(source);
        if (!stat.isFile()) throw new Error('Folders are not supported.');
        if (stat.size > MAX_FILE_BYTES) throw new Error('Files over 100 MB are not supported.');
        const name = path.basename(source);
        const category = categorize(name);
        const target = await storeFile(category, name, destination => fs.copyFile(source, destination));
        added.push({
          id: randomUUID(),
          kind: 'file',
          name: path.basename(target),
          category,
          path: target,
          size: stat.size,
          addedAt: Date.now()
        });
      } catch (error) {
        console.error('Pocket could not store a dropped file:', error);
        skipped.push(path.basename(String(source)));
      }
    }
    if (added.length) await mutate(items => trimToLimit([...added, ...items]));
    return { added, skipped };
  }

  async function addImage(bytes, mimeType) {
    const extension = mimeType === 'image/jpeg' ? '.jpg' : '.png';
    const buffer = Buffer.from(bytes);
    if (buffer.length === 0 || buffer.length > MAX_FILE_BYTES) {
      throw new Error('That image is empty or too large.');
    }
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const target = await storeFile('Screenshots', `Screenshot ${stamp}${extension}`, destination =>
      fs.writeFile(destination, buffer));
    const item = {
      id: randomUUID(),
      kind: 'file',
      name: path.basename(target),
      category: 'Screenshots',
      path: target,
      size: buffer.length,
      addedAt: Date.now()
    };
    await mutate(items => trimToLimit([item, ...items]));
    return item;
  }

  async function addLink(url) {
    const parsed = new URL(url);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new Error('Only web links can be added.');
    }
    const item = {
      id: randomUUID(),
      kind: 'link',
      name: parsed.hostname + (parsed.pathname === '/' ? '' : parsed.pathname),
      category: 'Links',
      url: parsed.href,
      addedAt: Date.now()
    };
    await mutate(items => trimToLimit([item, ...items]));
    return item;
  }

  async function find(id) {
    const item = (await list()).find(candidate => candidate.id === id);
    if (!item) throw new Error('That item is no longer in your Pocket.');
    return item;
  }

  async function remove(id) {
    await mutate(async items => {
      const target = items.find(item => item.id === id);
      if (target?.path) await fs.rm(target.path, { force: true });
      return items.filter(item => item.id !== id);
    });
  }

  async function clear() {
    await mutate(async items => {
      for (const item of items) {
        if (item.path) await fs.rm(item.path, { force: true });
      }
      return [];
    });
  }

  return { list, addFiles, addImage, addLink, find, remove, clear };
}

module.exports = { createPocket, categorize };
