import { useTranslation } from 'react-i18next';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from '@/lib/zod';
import { toast } from 'sonner';
import { emptyGroup } from '@/storage/model';
import { repository } from '@/storage/repository';
import { useRayTabStore } from '@/storage/store';
import { useConfirm } from '@/components/ui/confirm-dialog';
import { Button } from '@/components/ui/button';
import { backupSchema, parseBackup, restoreBackup } from '@/features/backup/backup';
import {
  fileListSchema,
  usePreviewOperation,
  useDraftStatus,
  type DraftReporter,
  SettingsFilePicker,
  SettingsSelect,
  FormError,
} from './SettingsControls';
const restoreSchema = z
  .object({
    action: z.enum(['preview', 'restore']),
    file: fileListSchema.optional(),
    document: backupSchema.optional(),
    mode: z.enum(['merge', 'replace']),
  })
  .superRefine((value, ctx) => {
    if (value.action === 'preview' && !value.file?.length)
      ctx.addIssue({ code: 'custom', path: ['file'], message: 'settings.chooseBackupFile' });
    if (value.action === 'restore' && !value.document)
      ctx.addIssue({ code: 'custom', path: ['document'], message: 'settings.chooseBackupFile' });
  });

export function BackupRestore({ report }: { report: DraftReporter }) {
  const { t } = useTranslation();
  const refresh = useRayTabStore((store) => store.refresh);
  const [confirm, confirmation] = useConfirm();
  const defaults = {
    action: 'preview' as const,
    file: undefined,
    document: undefined,
    mode: 'replace' as const,
  };
  const form = useForm<z.input<typeof restoreSchema>, unknown, z.output<typeof restoreSchema>>({
    resolver: zodResolver(restoreSchema),
    defaultValues: defaults,
  });
  const { isSubmitting, errors } = form.formState;
  const { document: backup, mode, file } = form.watch();
  const data = backup?.payload?.data;
  useDraftStatus('backup-restore', Boolean(file?.length || backup), isSubmitting, report);
  function clearRestore() {
    form.resetField('file');
    form.reset(defaults);
  }
  const previewOperation = usePreviewOperation((message) => form.setError('root', { message }));
  const submit = form.handleSubmit((values) =>
    previewOperation(async (isCurrent) => {
      if (values.action === 'preview') {
        form.setValue('document', undefined);
        const document = parseBackup(await values.file![0].text());
        if (!isCurrent()) return;
        form.setValue('document', document, {
          shouldDirty: true,
        });
        form.clearErrors();
        return;
      }
      if (!values.document) return;
      if (
        values.mode === 'replace' &&
        !(await confirm({
          title: t('settings.replaceTitle'),
          description: t('settings.replaceHelp'),
          confirmText: t('settings.replaceRestore'),
          cancelText: t('settings.cancel'),
          variant: 'destructive',
        }))
      )
        return;
      if (!isCurrent()) return;
      const current = await repository.read();
      if (!isCurrent()) return;
      const result = restoreBackup(current, values.document, values.mode);
      await repository.restore(result.state, result.resources, current.revision);
      await refresh();
      clearRestore();
      toast.success(t('settings.backupRestored'));
      if (!isCurrent()) return;
      const { recovery } = result;
      if (recovery) {
        toast.info(
          t('settings.syncRecovered', {
            sites: recovery.sites,
            folders: recovery.folders,
            group:
              result.state.data.groups.find((group) => group.id === recovery.groupId)?.name ??
              'Recovered',
          }),
        );
      }
    }),
  );
  return (
    <form className="settings-form grid min-w-0 gap-3.5 text-sm" noValidate onSubmit={submit}>
      <SettingsFilePicker
        label={t('settings.backupFile')}
        format="JSON"
        file={file}
        accept="application/json,.json"
        registration={form.register('file', {
          onChange: () => {
            form.setValue('document', undefined, { shouldDirty: true });
          },
        })}
        disabled={isSubmitting}
        invalid={Boolean(errors.file)}
      />
      <FormError error={errors.file} />
      <div className="settings-form-actions">
        <Button
          type="submit"
          size="form-action"
          disabled={isSubmitting}
          onClick={() => form.setValue('action', 'preview')}
        >
          {t('settings.previewBackup')}
        </Button>
      </div>
      {backup && !data && <p>{t('messages.noCompatibleBackupData')}</p>}
      {data && (
        <div className="data-preview">
          <div className="data-preview-content">
            <strong>{t('settings.backupPreview')}</strong>
            <p className="wrap-anywhere text-xs leading-5 text-muted-foreground">
              {t('settings.spaceSummary', {
                groups: data.groups.filter((group) => group.id !== emptyGroup.id).length,
                folders: data.folders.length,
                sites: data.sites.length,
              })}
            </p>
          </div>
          <SettingsSelect
            label={t('settings.restoreMode')}
            value={mode}
            options={[
              ['replace', t('settings.replaceRestore')],
              ['merge', t('settings.mergeRestore')],
            ]}
            onChange={(value) => form.setValue('mode', value, { shouldDirty: true })}
            disabled={isSubmitting}
          />
          <p className="wrap-anywhere text-xs leading-5 text-muted-foreground">
            {t(mode === 'merge' ? 'settings.mergeHelp' : 'settings.replaceModeHelp')}
          </p>
          <div className="settings-form-actions border-t border-border pt-3">
            <Button
              type="submit"
              size="form-action"
              variant={mode === 'replace' ? 'destructive' : 'default'}
              disabled={isSubmitting}
              onClick={() => form.setValue('action', 'restore')}
            >
              {t(
                isSubmitting
                  ? 'settings.restoring'
                  : mode === 'replace'
                    ? 'settings.replaceRestore'
                    : 'settings.mergeRestore',
              )}
            </Button>
          </div>
        </div>
      )}
      <FormError error={errors.document} />
      <FormError error={errors.root} />
      {confirmation}
    </form>
  );
}
