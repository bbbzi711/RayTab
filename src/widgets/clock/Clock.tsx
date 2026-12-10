import { memo, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import type { Language } from '@/locales';
import { Tooltip } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';

export const Clock = memo(function Clock({
  language,
  hour12,
  showClock = true,
  showDate = true,
  showLunar = true,
  showGreeting = true,
  compact = false,
  onToggleFocus,
  focusLabel,
}: {
  language: Language;
  hour12: boolean;
  showClock?: boolean;
  showDate?: boolean;
  showLunar?: boolean;
  showGreeting?: boolean;
  compact?: boolean;
  onToggleFocus?: () => void;
  focusLabel?: string;
}) {
  const { t } = useTranslation();
  const locale = language === 'en' ? 'en-US' : 'zh-CN';
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    let timer: number;
    const tick = () => {
      setNow(new Date());
      timer = window.setTimeout(tick, 60_000 - (Date.now() % 60_000));
    };
    const resume = () => {
      if (!document.hidden) {
        clearTimeout(timer);
        tick();
      }
    };
    tick();
    document.addEventListener('visibilitychange', resume);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', resume);
    };
  }, []);

  const timeString = now.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit', hour12 });

  const dateStr = now.toLocaleDateString(locale, {
    month: 'numeric',
    day: 'numeric',
  });
  const weekdayStr = now.toLocaleDateString(locale, { weekday: 'long' });
  const dateSegments = language === 'en' ? [weekdayStr, dateStr] : [dateStr, weekdayStr];

  const time = (
    <time
      className={cn(
        'block tabular-nums text-[var(--home-clock-color,#fff)] leading-none',
        compact
          ? 'mb-2 text-[50px]/[1.05] font-light tracking-[-0.04em] sm:text-[66px]/[1.05]'
          : 'mb-2.5 text-[68px] leading-none font-light tracking-[-0.04em] sm:text-[84px]',
      )}
      dateTime={now.toISOString()}
    >
      {timeString}
    </time>
  );
  return (
    <section
      className={cn(
        'flex flex-col items-center justify-center select-none text-center',
        compact ? 'mb-0' : 'mb-6',
      )}
      aria-label={t('clock.label')}
    >
      {showClock &&
        (onToggleFocus ? (
          <Tooltip content={focusLabel}>
            <button
              type="button"
              aria-label={focusLabel}
              onClick={onToggleFocus}
              className="cursor-pointer rounded-md border-0 bg-transparent p-0 transition-opacity hover:opacity-80"
            >
              {time}
            </button>
          </Tooltip>
        ) : (
          time
        ))}
      {(showDate || showLunar) && (
        <p
          className={cn(
            'flex items-center justify-center gap-2 font-medium tracking-[0.01em] text-[var(--home-date-color,#fff)] opacity-90',
            compact ? 'text-[13px] sm:text-sm' : 'text-[13px] sm:text-[15px]',
          )}
        >
          {showDate && (
            <span className="inline-flex items-center gap-2">
              {dateSegments.map((segment) => (
                <span key={segment}>{segment}</span>
              ))}
            </span>
          )}
          {showDate && showLunar && (
            <span aria-hidden="true" className="opacity-75">
              ·
            </span>
          )}
          {showLunar && <span>{formatLunar(now, language)}</span>}
        </p>
      )}
      {showGreeting && (
        <p className="mt-1.5 text-[13px] font-normal tracking-wide text-[var(--home-greeting-color,#fff)] opacity-90">
          {greeting(now, t)}
        </p>
      )}
    </section>
  );
});

function formatLunar(date: Date, language: Language) {
  try {
    return new Intl.DateTimeFormat(language === 'en' ? 'en-u-ca-chinese' : 'zh-CN-u-ca-chinese', {
      month: 'long',
      day: 'numeric',
    }).format(date);
  } catch {
    return '';
  }
}

function greeting(date: Date, t: TFunction) {
  const hour = date.getHours();
  const period =
    hour < 5
      ? 'night'
      : hour < 11
        ? 'morning'
        : hour < 14
          ? 'noon'
          : hour < 19
            ? 'afternoon'
            : 'evening';
  return t(`clock.${period}`);
}
