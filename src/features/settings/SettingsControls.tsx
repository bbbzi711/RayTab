import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Check, FileUp } from 'lucide-react';
import { ToggleGroup } from 'radix-ui';
import { Button } from '@/components/ui/button';
import type { SpaceSettings } from '@/storage/model';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Slider } from '@/components/ui/slider';
import { Switch } from '@/components/ui/switch';
import { useTranslation } from 'react-i18next';
import type { FieldError, UseFormRegisterReturn } from 'react-hook-form';

import { z } from '@/lib/zod';
import { errorMessage } from '@/lib/errors';

export const fileListSchema = z.custom<FileList>(
  (value) => typeof FileList !== 'undefined' && value instanceof FileList,
);
export function usePreviewOperation(onError: (message: string) => void) {
  const version = useRef(0);
  useEffect(
    () => () => {
      version.current++;
    },
    [],
  );
  return async (operation: (isCurrent: () => boolean) => Promise<void>) => {
    const startedAt = version.current;
    const isCurrent = () => startedAt === version.current;
    try {
      await operation(isCurrent);
    } catch (reason) {
      if (isCurrent()) onError(errorMessage(reason));
    }
  };
}

export type DraftReporter = (id: string, dirty: boolean, busy: boolean) => void;

export function useDraftStatus(id: string, dirty: boolean, busy: boolean, report?: DraftReporter) {
  useEffect(() => report?.(id, dirty, busy), [id, dirty, busy, report]);
  useEffect(() => () => report?.(id, false, false), [id, report]);
}

/** Keep a second click from starting work before React renders the busy state. */
export function useSettingsAction<Action extends string>() {
  const running = useRef(false);
  const [pending, setPending] = useState<Action>();
  async function run(action: Action, perform: () => Promise<void>) {
    if (running.current) return;
    running.current = true;
    setPending(action);
    try {
      await perform();
    } finally {
      running.current = false;
      setPending(undefined);
    }
  }
  return { pending, run };
}

export function FormError({ error }: { error?: FieldError | { message?: string } }) {
  const { t } = useTranslation();
  if (!error?.message) return null;
  return (
    <p className="m-0 wrap-anywhere text-xs text-destructive" role="alert">
      {['settings.', 'messages.', 'errors.', 'navigation.'].some((prefix) =>
        error.message!.startsWith(prefix),
      )
        ? t(error.message)
        : error.message}
    </p>
  );
}

export function SettingsSection({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <section className="settings-section grid min-w-0 gap-2">
      {title && (
        <h3 className="px-(--settings-label-inset) text-xs font-semibold leading-5 text-muted-foreground">
          {title}
        </h3>
      )}
      <div className="settings-section-body grid min-w-0 gap-0.5 rounded-[16px] border border-[var(--glass-card-border)] bg-[var(--glass-card-surface)] px-(--settings-card-inset) py-1.5 shadow-[inset_0_1px_0_var(--glass-drawer-highlight)]">
        {children}
      </div>
    </section>
  );
}

export function SettingsFilePicker({
  label,
  accept,
  format,
  file,
  registration,
  disabled,
  invalid,
  actionLabel,
}: {
  label: string;
  accept: string;
  format?: string;
  file?: FileList;
  registration: UseFormRegisterReturn;
  disabled: boolean;
  invalid: boolean;
  actionLabel?: string;
}) {
  const { t } = useTranslation();
  const id = useId();
  const filename = file?.[0]?.name;
  const showFormat = format && !filename;
  return (
    <div className="settings-file-picker" data-disabled={disabled || undefined}>
      <input
        id={id}
        className="settings-file-input"
        type="file"
        accept={accept}
        aria-label={label}
        aria-describedby={showFormat ? id + '-format' : undefined}
        aria-invalid={invalid}
        {...registration}
        disabled={disabled}
      />
      <label htmlFor={id} className="settings-file-surface">
        <FileUp size={22} aria-hidden="true" />
        <span className="settings-file-description">
          <strong title={filename}>{filename || label}</strong>
          {showFormat && <small id={id + '-format'}>{format}</small>}
        </span>
        <span className="settings-file-action" aria-hidden="true">
          {actionLabel ??
            t(file?.length ? 'settings.dataTasks.changeFile' : 'settings.dataTasks.chooseFile')}
        </span>
      </label>
    </div>
  );
}

export function Toggle({
  label,
  checked,
  onChange,
  disabled,
}: {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
}) {
  const id = useId();
  return (
    <div className="setting-row setting-control-row">
      <label htmlFor={id}>{label}</label>
      <Switch
        id={id}
        className="relative after:absolute after:-inset-y-2 after:-inset-x-0.5"
        checked={checked}
        onCheckedChange={onChange}
        disabled={disabled}
      />
    </div>
  );
}

export function ThemeSetting({
  value,
  onChange,
}: {
  value: SpaceSettings['theme'];
  onChange: (value: SpaceSettings['theme']) => void;
}) {
  const { t } = useTranslation();
  return (
    <ToggleGroup.Root
      type="multiple"
      orientation="horizontal"
      className="theme-options grid grid-cols-3 gap-2"
      aria-label={t('settings.theme')}
      value={[value]}
      onValueChange={(next) => {
        // Keep toolbar activation semantics, with exactly one active theme.
        const selected = next.at(-1);
        if (selected) onChange(selected as SpaceSettings['theme']);
      }}
    >
      {(['light', 'dark', 'system'] as const).map((theme) => (
        <Button key={theme} asChild variant="choice" size="choice" className="justify-start">
          <ToggleGroup.Item value={theme} className="relative min-w-0">
            <span className="theme-preview" data-theme-option={theme} aria-hidden="true">
              <span className="theme-preview-rail" />
              <span className="theme-preview-content">
                <i />
                <i />
                <i />
                <i />
              </span>
            </span>
            <span>{t('settings.themes.' + theme)}</span>
            {value === theme && (
              <span
                className="absolute right-1.5 top-1.5 flex size-4 items-center justify-center rounded-full bg-primary text-primary-foreground"
                aria-hidden="true"
              >
                <Check className="size-2.5" />
              </span>
            )}
          </ToggleGroup.Item>
        </Button>
      ))}
    </ToggleGroup.Root>
  );
}

export function SegmentedSetting<T extends string>({
  label,
  value,
  options,
  text,
  onChange,
}: {
  label: string;
  value: T;
  options: readonly T[];
  text: (option: T) => string;
  onChange: (option: T) => void;
}) {
  return (
    <div className="grid gap-2 py-2">
      <span className="text-[13px] font-[450]">{label}</span>
      <ToggleGroup.Root
        type="multiple"
        orientation="horizontal"
        className="settings-segmented grid-cols-3"
        aria-label={label}
        value={[value]}
        onValueChange={(next) => {
          const selected = options.find((option) => option === next.at(-1));
          if (selected) onChange(selected);
        }}
      >
        {options.map((option) => (
          <ToggleGroup.Item key={option} value={option} className="settings-segmented-item">
            {text(option)}
          </ToggleGroup.Item>
        ))}
      </ToggleGroup.Root>
    </div>
  );
}

export function SettingsSelect<T extends string>({
  label,
  value,
  options,
  onChange,
  disabled,
  name,
  placeholder,
}: {
  label: string;
  value: T;
  options: readonly (readonly [T, string])[];
  onChange: (value: T) => void;
  disabled?: boolean;
  name?: string;
  placeholder?: string;
}) {
  const id = useId();
  return (
    <div className="setting-row setting-control-row settings-select-row">
      <label htmlFor={id}>{label}</label>
      <Select
        value={value}
        onValueChange={(next) => {
          const option = options.find(([value]) => value === next);
          if (option) onChange(option[0]);
        }}
        disabled={disabled}
        name={name}
      >
        <SelectTrigger id={id} className="w-32 max-w-[60%]">
          <SelectValue placeholder={placeholder} />
        </SelectTrigger>
        <SelectContent>
          {options.map(([option, text]) => (
            <SelectItem key={option} value={option}>
              {text}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

export function RangeSetting({
  label,
  value,
  min,
  max,
  step,
  format = String,
  onPreview,
  onCommit,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  format?: (value: number) => string;
  onPreview: (value: number) => void;
  onCommit: (value: number) => void;
}) {
  const id = useId();
  return (
    <div className="setting-range grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 py-2 text-[13px] leading-5">
      <label id={id}>{label}</label>
      <Slider
        className="col-span-2 row-start-2"
        value={[value]}
        min={min}
        max={max}
        step={step}
        onValueChange={([next]) => onPreview(next)}
        onValueCommit={([next]) => onCommit(next)}
        thumbProps={{ 'aria-labelledby': id, 'aria-valuetext': format(value) }}
      />
      <output className="col-start-2 row-start-1 whitespace-nowrap text-right text-xs text-muted-foreground tabular-nums">
        {format(value)}
      </output>
    </div>
  );
}
