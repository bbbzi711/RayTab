import { useMemo, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from '@/lib/zod';
import { useTranslation } from 'react-i18next';
import { listGroups } from '@/storage/model';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { BackupRestore } from './BackupRestore';
import { createBackup, encodeBackup } from '@/features/data/backup';
import {
  deduplicateBookmarks,
  parseBookmarkHtml,
  readBrowserBookmarks,
} from '@/features/data/bookmarks';
import { hydrateSiteIcons } from '@/features/navigation/site-draft';
import { useRayTabStore } from '@/storage/store';
import { repository } from '@/storage/repository';
import { errorMessage } from '@/lib/errors';
import {
  FormError,
  useSettingsAction,
  usePreviewOperation,
  fileListSchema,
  SettingsFilePicker,
  SettingsSection,
  SettingsSelect,
  useDraftStatus,
  type DraftReporter,
} from './SettingsControls';

const candidateSchema = z.object({
  title: z.string(),
  url: z.string(),
  folder: z.string().optional(),
  path: z.array(z.string()),
});
export const bookmarkImportSchema = z
  .object({
    action: z.enum(['file', 'browser', 'import']),
    file: fileListSchema.optional(),
    items: z.array(candidateSchema),
    duplicateMode: z.enum(['skip-url', 'keep-all']),
    organizeMode: z.enum(['folders', 'flat']),
    groupId: z.string().min(1, 'settings.required'),
  })
  .superRefine((value, ctx) => {
    if (value.action === 'file' && !value.file?.length)
      ctx.addIssue({ code: 'custom', path: ['file'], message: 'settings.chooseBookmarkFile' });
    if (value.action === 'import' && !value.items.length)
      ctx.addIssue({ code: 'custom', path: ['items'], message: 'settings.noBookmarks' });
  });
export function DataSettings({
  report,
  disabled,
  cloudRestore,
}: {
  report: DraftReporter;
  disabled: boolean;
  cloudRestore: { available: boolean; run: () => void; hint?: string };
}) {
  const { t } = useTranslation();
  const exporting = useSettingsAction<'export'>();
  const [exportError, setExportError] = useState<string>();
  useDraftStatus('backup-export', false, Boolean(exporting.pending), report);
  const [task, setTask] = useState<'import' | 'export' | 'restore'>();
  const [openedImport, setOpenedImport] = useState(false);
  const [showLocalRestore, setShowLocalRestore] = useState(false);

  async function exportBackup() {
    setTask('export');
    setExportError(undefined);
    try {
      const { state, resources } = await repository.snapshot();
      const backup = await createBackup(state, resources);
      download(
        'raytab-backup-' + backup.createdAt.slice(0, 10) + '.json',
        JSON.stringify(encodeBackup(backup), null, 2),
      );
    } catch (reason) {
      setExportError(errorMessage(reason));
    }
  }
  return (
    <SettingsSection title={t('settings.sections.dataManagement')}>
      <div className="min-w-0 divide-y divide-border">
        <div className="py-1">
          <div className="sync-overview min-h-10">
            <span className="min-w-0 text-[13px] font-medium">{t('settings.importBookmarks')}</span>
            <div className="settings-form-actions">
              <Button
                type="button"
                size="form-action"
                variant={task === 'import' ? 'secondary' : 'outline'}
                aria-expanded={task === 'import'}
                aria-controls="backup-task-import"
                disabled={disabled}
                onClick={() => {
                  setOpenedImport(true);
                  setTask(task === 'import' ? undefined : 'import');
                }}
              >
                {t('settings.importBookmarks')}
              </Button>
            </div>
          </div>
          <div
            id="backup-task-import"
            className="mt-3 border-t border-border pt-3.5"
            hidden={task !== 'import'}
          >
            {openedImport && <BookmarkImport report={report} />}
          </div>
        </div>
        <div className="py-1">
          <div className="sync-overview min-h-10">
            <h3 className="min-w-0 text-[13px] font-medium">{t('settings.backupActionsTitle')}</h3>
            <div className="settings-form-actions">
              <Button
                type="button"
                size="form-action"
                variant="outline"
                disabled={disabled || Boolean(exporting.pending)}
                onClick={() => void exporting.run('export', exportBackup)}
              >
                {t('settings.exportAction')}
              </Button>
              <Button
                type="button"
                size="form-action"
                variant={task === 'restore' ? 'secondary' : 'outline'}
                aria-expanded={task === 'restore'}
                aria-controls="backup-task-restore"
                disabled={disabled}
                onClick={() => setTask(task === 'restore' ? undefined : 'restore')}
              >
                {t('settings.restoreAction')}
              </Button>
            </div>
          </div>
          {task === 'export' && exportError && (
            <div className="mt-3 border-t border-border pt-4">
              <FormError error={{ message: exportError }} />
            </div>
          )}
          <div
            id="backup-task-restore"
            className="mt-3 border-t border-border pt-4"
            hidden={task !== 'restore'}
          >
            <fieldset className="min-w-0" disabled={disabled} aria-labelledby="backup-source-label">
              <div className="sync-overview">
                <span id="backup-source-label" className="text-sm">
                  {t('settings.restoreSource')}
                </span>
                <div className="settings-form-actions">
                  <Button
                    type="button"
                    size="form-action"
                    variant={showLocalRestore ? 'secondary' : 'outline'}
                    aria-expanded={showLocalRestore}
                    aria-controls="backup-local-restore"
                    onClick={() => setShowLocalRestore(!showLocalRestore)}
                  >
                    {t('settings.localFile')}
                  </Button>
                  <Button
                    type="button"
                    size="form-action"
                    variant="outline"
                    disabled={!cloudRestore.available}
                    aria-describedby={
                      !showLocalRestore && cloudRestore.hint ? 'backup-cloud-hint' : undefined
                    }
                    onClick={() => {
                      setShowLocalRestore(false);
                      cloudRestore.run();
                    }}
                  >
                    {t('settings.cloudBackup')}
                  </Button>
                </div>
              </div>
              {!showLocalRestore && cloudRestore.hint && (
                <p id="backup-cloud-hint" className="mt-2 text-xs leading-5 text-muted-foreground">
                  {cloudRestore.hint}
                </p>
              )}
            </fieldset>
            <div id="backup-local-restore" hidden={!showLocalRestore} className="pt-4">
              <BackupRestore report={report} />
            </div>
          </div>
        </div>
      </div>
    </SettingsSection>
  );
}

function BookmarkImport({ report }: { report: DraftReporter }) {
  const { t } = useTranslation();
  const dispatch = useRayTabStore((store) => store.dispatch);
  const state = useRayTabStore((store) => store.state)!;
  const groups = useMemo(() => listGroups(state), [state]);
  const selectedGroup = state.local.activeGroup;
  const activeGroup = groups.find((group) => group.id === selectedGroup)?.id ?? groups[0]?.id ?? '';
  const defaults = {
    action: 'file' as const,
    file: undefined,
    items: [],
    duplicateMode: 'skip-url' as const,
    organizeMode: 'flat' as const,
    groupId: activeGroup,
  };
  const form = useForm<z.infer<typeof bookmarkImportSchema>>({
    resolver: zodResolver(bookmarkImportSchema),
    defaultValues: defaults,
  });
  const { isSubmitting, errors } = form.formState;
  const { items, duplicateMode, organizeMode, file, groupId: targetId } = form.watch();
  useDraftStatus('bookmark-import', Boolean(file?.length || items.length), isSubmitting, report);
  const target = groups.find((group) => group.id === targetId);
  const targetSites = target && state.data.sites;
  const candidates = useMemo(
    () =>
      deduplicateBookmarks(
        organizeMode === 'flat' ? items.map(({ folder, ...item }) => item) : items,
        targetSites?.filter((site) => site.groupId === targetId).map((site) => site.url) ?? [],
        duplicateMode,
      ),
    [items, organizeMode, duplicateMode, targetSites, targetId],
  );
  function clearImport() {
    form.resetField('file');
    form.reset(defaults);
  }
  const previewOperation = usePreviewOperation((message) => form.setError('root', { message }));
  const submit = form.handleSubmit((values) =>
    previewOperation(async (isCurrent) => {
      if (values.action !== 'import') {
        const parsed =
          values.action === 'browser'
            ? await readBrowserBookmarks()
            : parseBookmarkHtml(await values.file![0].text());
        if (!isCurrent()) return;
        form.setValue('items', parsed, { shouldDirty: true });
        form.clearErrors();
        return;
      }
      if (!target || target.id !== values.groupId) {
        form.setError('groupId', { message: 'navigation.chooseLocation' });
        return;
      }
      const existingIds = new Set(
        (useRayTabStore.getState().state?.data.sites ?? []).map((site) => site.id),
      );
      await dispatch({
        type: 'import-bookmarks',
        groupId: values.groupId,
        items: candidates,
      });
      const importedIds = (useRayTabStore.getState().state?.data.sites ?? [])
        .filter(
          (site) =>
            !existingIds.has(site.id) && site.icon.source === 'auto' && !site.icon.resourceId,
        )
        .map((site) => site.id);
      if (importedIds.length)
        void hydrateSiteIcons(importedIds).catch((reason) => toast.error(errorMessage(reason)));
      if (!isCurrent()) return;
      clearImport();
      toast.success(t('settings.bookmarksImported', { count: candidates.length }));
    }),
  );
  return (
    <form className="settings-form grid min-w-0 gap-3.5 text-sm" noValidate onSubmit={submit}>
      <SettingsFilePicker
        label={t('settings.bookmarkFile')}
        file={file}
        accept="text/html,.html"
        registration={form.register('file', {
          onChange: () => form.setValue('items', [], { shouldDirty: true }),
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
          onClick={() => form.setValue('action', 'file')}
        >
          {t('settings.previewFile')}
        </Button>
        <Button
          type="submit"
          variant="outline"
          size="form-action"
          disabled={isSubmitting || typeof browser === 'undefined' || !browser.permissions?.request}
          onClick={() => form.setValue('action', 'browser')}
        >
          {t('settings.readBookmarks')}
        </Button>
      </div>
      {items.length > 0 && (
        <div className="data-preview">
          <div className="data-preview-options">
            <SettingsSelect
              label={t('settings.organize')}
              value={organizeMode}
              options={[
                ['flat', t('settings.flat')],
                ['folders', t('settings.keepFolders')],
              ]}
              onChange={(value) => form.setValue('organizeMode', value, { shouldDirty: true })}
              disabled={isSubmitting}
            />
            <SettingsSelect
              label={t('settings.duplicates')}
              value={duplicateMode}
              options={[
                ['skip-url', t('settings.skipDuplicates')],
                ['keep-all', t('settings.keepAll')],
              ]}
              onChange={(value) => form.setValue('duplicateMode', value, { shouldDirty: true })}
              disabled={isSubmitting}
            />
            <SettingsSelect
              label={t('settings.targetGroup')}
              value={targetId}
              options={groups.map((group) => [group.id, group.name])}
              onChange={(value) => form.setValue('groupId', value, { shouldDirty: true })}
              disabled={isSubmitting}
            />
          </div>
          <div className="data-preview-content">
            <strong>{t('settings.bookmarkPreview')}</strong>
            <p className="wrap-anywhere text-xs leading-5 text-muted-foreground">
              {t('settings.importSummary', {
                count: candidates.length,
                duplicates: items.length - candidates.length,
                folders: new Set(candidates.map((item) => item.folder).filter(Boolean)).size,
              })}
            </p>
            <ul className="settings-bookmark-preview" aria-label={t('settings.bookmarkPreview')}>
              {candidates.slice(0, 8).map((item, index) => (
                <li key={item.url + ':' + index}>
                  <span title={item.title}>{item.title}</span>
                  <small title={item.url}>{item.url}</small>
                </li>
              ))}
            </ul>
            {candidates.length > 8 && (
              <p className="wrap-anywhere text-xs leading-5 text-muted-foreground">
                {t('settings.remainingBookmarks', { count: candidates.length - 8 })}
              </p>
            )}
          </div>
          <div className="settings-form-actions border-t border-border pt-3">
            <Button
              type="submit"
              size="form-action"
              disabled={isSubmitting || !target || !candidates.length}
              onClick={() => form.setValue('action', 'import')}
            >
              {t(isSubmitting ? 'settings.importing' : 'settings.confirmImport')}
            </Button>
          </div>
        </div>
      )}
      <FormError error={errors.items} />
      <FormError error={errors.groupId} />
      <FormError error={errors.root} />
    </form>
  );
}

function download(name: string, contents: string) {
  const url = URL.createObjectURL(new Blob([contents], { type: 'application/json' }));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = name;
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
