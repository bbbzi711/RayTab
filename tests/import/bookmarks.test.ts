import { describe, expect, it } from 'vitest';
import { deduplicateBookmarks, parseBookmarkHtml } from '../../src/features/import/bookmarks';

describe('bookmark import', () => {
  const html = `<!DOCTYPE NETSCAPE-Bookmark-file-1><DL><p>
    <DT><H3>开发</H3><DL><p>
      <DT><A HREF="https://github.com">GitHub</A>
      <DT><A HREF="javascript:alert(1)">Unsafe</A>
    </DL><p>
    <DT><A HREF="https://example.com/path">Example</A>
  </DL>`;

  it('extracts folders and ignores unsupported links', () => {
    expect(parseBookmarkHtml(html)).toEqual([
      { title: 'GitHub', url: 'https://github.com/', folder: '开发', path: ['开发'] },
      { title: 'Example', url: 'https://example.com/path', folder: undefined, path: [] },
    ]);
  });

  it('skips existing and repeated URLs, preserving the first bookmark unless all are requested', () => {
    const [existing, first] = parseBookmarkHtml(html);
    const duplicate = {
      ...first,
      url: 'https://EXAMPLE.com:443/path',
      title: 'Other title',
      path: ['Other'],
    };
    const incoming = [existing, first, duplicate];
    const saved = ['https://GITHUB.com:443/'];
    expect(deduplicateBookmarks(incoming, saved, 'skip-url')).toEqual([first]);
    expect(deduplicateBookmarks(incoming, saved, 'keep-all')).toEqual(incoming);
  });
});
