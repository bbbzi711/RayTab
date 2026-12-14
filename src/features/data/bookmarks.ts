import { Parser } from 'htmlparser2';
import { AppError } from '@/lib/errors';
import { normalizeUrl } from '@/storage/model';

export type BookmarkCandidate = {
  title: string;
  url: string;
  folder?: string;
  path: string[];
};

export function parseBookmarkHtml(html: string): BookmarkCandidate[] {
  const stack: string[] = [];
  const result: BookmarkCandidate[] = [];
  let pendingFolder = '';
  let current: { tag: string; text: string; href?: string } | undefined;
  const parser = new Parser({
    onopentag(tag, attributes) {
      if (tag === 'dl') {
        stack.push(pendingFolder);
        pendingFolder = '';
      }
      if (tag === 'a' || tag === 'h3') current = { tag, text: '', href: attributes.href };
    },
    ontext(text) {
      if (current) current.text += text;
    },
    onclosetag(tag) {
      if (tag === 'dl') stack.pop();
      if (!current || tag !== current.tag) return;
      const { text, href } = current;
      current = undefined;
      if (tag === 'h3') pendingFolder = text.trim();
      else if (href) {
        try {
          const url = normalizeUrl(new URL(href).href);
          const path = stack.filter(Boolean);
          result.push({
            title: text.trim() || new URL(url).hostname,
            url,
            folder: path.join(' / ') || undefined,
            path,
          });
        } catch {
          /* Ignore browser-internal and malformed URLs. */
        }
      }
    },
  });
  parser.end(html);
  if (!result.length) throw new AppError('messages.noImportableHttpOrHttpsBookmarksWereFound');
  return result;
}

export async function readBrowserBookmarks(): Promise<BookmarkCandidate[]> {
  const allowed = await browser.permissions.request({ permissions: ['bookmarks'] });
  if (!allowed) throw new AppError('messages.browserBookmarkAccessWasNotGranted');
  const roots = await browser.bookmarks.getTree();
  const result: BookmarkCandidate[] = [];
  const visit = (nodes: Browser.bookmarks.BookmarkTreeNode[], path: string[]) => {
    for (const node of nodes) {
      if (node.url) {
        try {
          result.push({
            title: node.title || new URL(node.url).hostname,
            url: normalizeUrl(node.url),
            folder: path.length ? path.join(' / ') : undefined,
            path,
          });
        } catch {
          /* Ignore unsupported URLs. */
        }
      }
      if (node.children) visit(node.children, node.title ? [...path, node.title] : path);
    }
  };
  visit(roots, []);
  return result;
}

export function deduplicateBookmarks(
  candidates: BookmarkCandidate[],
  existingUrls: string[],
  mode: 'skip-url' | 'keep-all',
) {
  if (mode === 'keep-all') return candidates;
  const seen = new Set(existingUrls.map(normalizeUrl));
  return candidates.filter((item) => {
    const key = normalizeUrl(item.url);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
