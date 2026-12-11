import type { ReactNode } from 'react';
import { Search } from 'lucide-react';
import baidu from 'simple-icons/icons/baidu.svg';
import duckduckgo from 'simple-icons/icons/duckduckgo.svg';
import { bingSvg, googleSvg } from './search-brand-svg';
import { IconFrame } from '@/components/ui/icon-frame';
import { BROWSER_SEARCH_ENGINE } from '@/storage/model';
const dataUrl = (svg: string) => `data:image/svg+xml,${encodeURIComponent(svg)}`;
const googleMark = dataUrl(googleSvg);
const bingMark = dataUrl(bingSvg);

export function getSearchEngineIcon(id: string, name: string): ReactNode {
  const key = id.toLowerCase();
  if (key === BROWSER_SEARCH_ENGINE)
    return (
      <IconFrame size="search">
        <Search className="brand-icon-glyph" aria-hidden="true" />
      </IconFrame>
    );
  if (key === 'google')
    return (
      <IconFrame size="search">
        <img src={googleMark} alt="" className="brand-icon-glyph" />
      </IconFrame>
    );
  if (key === 'bing')
    return (
      <IconFrame size="search">
        <img src={bingMark} alt="" className="brand-icon-glyph brand-icon-glyph--bing" />
      </IconFrame>
    );
  const icon = key === 'baidu' ? baidu : key === 'duckduckgo' ? duckduckgo : undefined;
  return (
    <IconFrame size="search">
      {icon ? (
        <span
          aria-hidden="true"
          className="brand-icon-glyph"
          style={{
            mask: `url("${icon}") center / contain no-repeat`,
            background: key === 'baidu' ? '#2932e1' : '#de5833',
          }}
        />
      ) : (
        <span className="search-engine-fallback">{name.slice(0, 1).toUpperCase()}</span>
      )}
    </IconFrame>
  );
}
