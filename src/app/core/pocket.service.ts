import { Injectable, signal } from '@angular/core';
import { getDroppedFilePath, invoke, listen } from './desktop-bridge';

export interface PocketItem {
  id: string;
  kind: 'file' | 'link';
  name: string;
  category: string;
  path?: string;
  url?: string;
  size?: number;
  addedAt: number;
}

interface AddFilesResult {
  added: PocketItem[];
  skipped: string[];
}

export interface PocketDropResult {
  added: number;
  skipped: number;
}

/** Picks the first web link out of a dropped uri-list or plain-text payload. */
export function parseDroppedLink(uriList: string, plainText: string): string | null {
  const candidates = [
    ...uriList.split(/\r?\n/).filter(line => line && !line.startsWith('#')),
    plainText.trim()
  ];
  for (const candidate of candidates) {
    try {
      const url = new URL(candidate.trim());
      if (url.protocol === 'http:' || url.protocol === 'https:') return url.href;
    } catch {
      // Not a link; try the next candidate.
    }
  }
  return null;
}

@Injectable({ providedIn: 'root' })
export class PocketService {
  readonly items = signal<PocketItem[]>([]);

  constructor() {
    void this.refresh();
    void listen('pocket-updated', () => void this.refresh()).catch(error => {
      console.error('Could not watch for Pocket changes:', error);
    });
  }

  async refresh(): Promise<void> {
    try {
      this.items.set(await invoke<PocketItem[]>('pocket:list'));
    } catch (error) {
      console.error('Could not load the Pocket:', error);
    }
  }

  async addFromDrop(data: DataTransfer): Promise<PocketDropResult> {
    const files = Array.from(data.files);
    const paths: string[] = [];
    const result: PocketDropResult = { added: 0, skipped: 0 };

    for (const file of files) {
      const filePath = getDroppedFilePath(file);
      if (filePath) {
        paths.push(filePath);
      } else if (file.type === 'image/png' || file.type === 'image/jpeg') {
        await invoke('pocket:add-image', { bytes: await file.arrayBuffer(), mimeType: file.type });
        result.added += 1;
      } else {
        result.skipped += 1;
      }
    }

    if (paths.length) {
      const outcome = await invoke<AddFilesResult>('pocket:add-files', { paths });
      result.added += outcome.added.length;
      result.skipped += outcome.skipped.length;
    }

    if (!files.length) {
      const link = parseDroppedLink(data.getData('text/uri-list'), data.getData('text/plain'));
      if (link) {
        await invoke('pocket:add-link', { url: link });
        result.added += 1;
      }
    }

    await this.refresh();
    return result;
  }

  open(id: string): Promise<void> {
    return invoke('pocket:open', { id });
  }

  reveal(id: string): Promise<void> {
    return invoke('pocket:reveal', { id });
  }

  startDrag(id: string): Promise<void> {
    return invoke('pocket:start-drag', { id });
  }

  async remove(id: string): Promise<void> {
    await invoke('pocket:remove', { id });
    await this.refresh();
  }

  async clear(): Promise<void> {
    await invoke('pocket:clear');
    await this.refresh();
  }
}
