import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useShallow } from 'zustand/react/shallow';
import { toast } from 'sonner';
import { ArrowRight, ChevronDown, Settings2, X } from 'lucide-react';
import { selectEffectiveSettings, useRayTabStore } from '@/storage/store';
import { BROWSER_SEARCH_ENGINE, browserSearchEnabled, type SpaceId } from '@/storage/model';
import { AppError, errorMessage } from '@/lib/errors';
import { getSearchEngineIcon } from '@/features/navigation/brandIcons';
import { Tooltip } from '@/components/ui/tooltip';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
} from '@/components/ui/dropdown-menu';

const searchActionClass =
  'rounded-full bg-transparent text-[color:var(--search-text)] opacity-78 hover:bg-transparent hover:opacity-100 hover:text-[color:var(--search-text)] focus-visible:opacity-100 data-[state=open]:bg-transparent data-[state=open]:opacity-100';

export function SearchBar({
  spaceId,
  onManageEngines,
}: {
  spaceId: SpaceId;
  onManageEngines?: () => void;
}) {
  const { t } = useTranslation();
  const settings = useRayTabStore(useShallow((store) => selectEffectiveSettings(store, spaceId)))!;
  const dispatch = useRayTabStore((store) => store.dispatch);
  const [query, setQuery] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);
  const focusSearchOnClose = useRef(false);
  useEffect(() => {
    const focusSearch = (event: KeyboardEvent) => {
      if (event.key !== '/' || event.ctrlKey || event.metaKey || event.altKey) return;
      if (document.querySelector('[role="dialog"]')) return;
      if (
        (event.target as HTMLElement | null)?.matches(
          'input, textarea, select, [contenteditable="true"]',
        )
      )
        return;
      event.preventDefault();
      inputRef.current?.focus();
    };
    window.addEventListener('keydown', focusSearch);
    return () => window.removeEventListener('keydown', focusSearch);
  }, []);
  const engine =
    settings.searchEngines.find((item) => item.id === settings.searchEngine) ??
    settings.searchEngines[0];
  const useBrowserSearch = browserSearchEnabled && settings.searchEngine === BROWSER_SEARCH_ENGINE;
  const focusAfterSelection = () => {
    focusSearchOnClose.current = true;
  };
  const search = async (event: FormEvent) => {
    event.preventDefault();
    const text = query.trim();
    if (!text) return;
    try {
      if (useBrowserSearch) {
        const chromeApi = (globalThis as typeof globalThis & { chrome?: typeof browser }).chrome;
        if (!chromeApi?.search?.query) {
          const manifest = chromeApi?.runtime?.getManifest?.();
          throw new AppError(
            manifest && !manifest.permissions?.includes('search')
              ? 'messages.browserSearchReloadRequired'
              : 'messages.browserSearchUnavailable',
          );
        }
        await chromeApi.search.query({
          text,
          disposition: settings.openInNewTab ? 'NEW_TAB' : 'CURRENT_TAB',
        });
      } else {
        const url = engine.url.replace('%s', encodeURIComponent(text));
        if (settings.openInNewTab) await browser.tabs.create({ url });
        else window.location.assign(url);
      }
      setQuery((current) => (current === query ? '' : current));
    } catch (reason) {
      toast.error(errorMessage(reason));
    }
  };
  return (
    <form className="search-shell" onSubmit={search} role="search">
      <DropdownMenu
        onOpenChange={(open) => {
          if (open) focusSearchOnClose.current = false;
        }}
      >
        <Tooltip content={t('messages.switchSearchEngine')} side="bottom">
          <DropdownMenuTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              className={cn(searchActionClass, 'min-w-9 gap-1.25 px-1.5 has-[>svg]:px-1.5')}
              aria-label={t('messages.switchSearchEngine')}
            >
              {getSearchEngineIcon(
                useBrowserSearch ? BROWSER_SEARCH_ENGINE : engine.id,
                engine.name,
              )}
              <ChevronDown
                className="ui-icon-compact transition-transform duration-150 [[data-state=open]_&]:rotate-180"
                aria-hidden="true"
              />
            </Button>
          </DropdownMenuTrigger>
        </Tooltip>
        <DropdownMenuContent
          align="start"
          // Align to the search shell, whose trigger is inset 11px horizontally and 6px vertically.
          alignOffset={-11}
          sideOffset={12}
          className="min-w-[min(192px,calc(100vw-16px))]"
          onCloseAutoFocus={(event) => {
            if (!focusSearchOnClose.current) return;
            event.preventDefault();
            focusSearchOnClose.current = false;
            inputRef.current?.focus();
          }}
        >
          <DropdownMenuRadioGroup
            value={settings.searchEngine}
            onValueChange={(value) => {
              void dispatch({ type: 'settings', spaceId, patch: { searchEngine: value } }).catch(
                (reason) => toast.error(errorMessage(reason)),
              );
            }}
          >
            {browserSearchEnabled && (
              <DropdownMenuRadioItem value={BROWSER_SEARCH_ENGINE} onSelect={focusAfterSelection}>
                {getSearchEngineIcon(BROWSER_SEARCH_ENGINE, '')}
                <span className="min-w-0 truncate">{t('messages.browserSearchEngine')}</span>
              </DropdownMenuRadioItem>
            )}
            {settings.searchEngines.map((item) => (
              <DropdownMenuRadioItem key={item.id} value={item.id} onSelect={focusAfterSelection}>
                {getSearchEngineIcon(item.id, item.name)}
                <span className="min-w-0 truncate">{item.name}</span>
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
          {onManageEngines && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={onManageEngines}>
                <Settings2 aria-hidden="true" />
                {t('settings.manageSearchEngines')}
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      <Input
        ref={inputRef}
        name="q"
        aria-label={t('messages.searchQuery')}
        placeholder={t('messages.searchTheWeb')}
        className="h-full flex-1 rounded-none border-0 bg-transparent px-2.5 text-[14px] text-inherit placeholder:text-[color:var(--search-placeholder)] focus-visible:ring-0"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== 'Escape') return;
          if (query) {
            event.preventDefault();
            setQuery('');
          } else {
            event.currentTarget.blur();
          }
        }}
        autoComplete="off"
      />
      {query.length > 0 && (
        <Tooltip content={t('messages.clear')} side="top">
          <Button
            type="button"
            aria-label={t('messages.clear')}
            variant="ghost"
            size="icon-sm"
            className={cn(searchActionClass, 'mr-0.5')}
            onClick={() => {
              setQuery('');
              inputRef.current?.focus();
            }}
          >
            <X className="ui-icon-compact" aria-hidden="true" />
          </Button>
        </Tooltip>
      )}
      <Tooltip content={t('messages.search')} side="bottom">
        <Button
          type="submit"
          disabled={!query.trim()}
          aria-label={t('messages.search')}
          variant="ghost"
          size="icon"
          className={cn(
            searchActionClass,
            'duration-[140ms] disabled:opacity-30',
            query.trim() && 'opacity-100',
          )}
        >
          <ArrowRight className="ui-icon-action" aria-hidden="true" />
        </Button>
      </Tooltip>
    </form>
  );
}
