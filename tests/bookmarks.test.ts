import { describe, expect, it } from 'vitest';
import { deduplicateBookmarks, parseBookmarkHtml } from '@/features/data/bookmarks';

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

it('decodes nested folders, inline text, apostrophes and HTML entities without truncating URLs', () => {
  const html = `<DL><DT><H3>Top &amp; more</H3><DL><DT><H3>Sub</H3><DL>
 <DT><A HREF = "https://b.test/o'reilly?x=1&amp;y=2#ref">O&#39;Reilly <b>Docs</b></A>
 </DL></DL><DT><A href='https://c.test/'></A></DL>`;
  expect(parseBookmarkHtml(html)).toEqual([
    {
      title: "O'Reilly Docs",
      url: "https://b.test/o'reilly?x=1&y=2#ref",
      folder: 'Top & more / Sub',
      path: ['Top & more', 'Sub'],
    },
    { title: 'c.test', url: 'https://c.test/', path: [] },
  ]);
});
