import { useEffect, useState } from 'react';
import { Controller, useForm, useWatch } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from '@/lib/zod';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Settings2 } from 'lucide-react';
import { DataSettings } from './DataSettings';
import { SyncConflictList } from './SyncConflictList';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useConfirm } from '@/components/ui/confirm-dialog';
import {
  clearSyncConfig,
  InvalidSyncConfigError,
  loadSyncSetup,
  loadSyncStatus,
  resolveSyncConflict,
  saveSyncConfig,
  synchronize,
  syncTarget,
  type SyncConfig,
  type SyncStatus,
} from '@/sync/core/engine';
import { SyncProviderError, type SyncConnection } from '@/sync/providers/types';
import { resolveWebDavFileUrl } from '@/sync/providers/webdav';
import type { SyncConflict } from '@/sync/core/merge';
import { useRayTabStore } from '@/storage/store';
import { errorMessage, storedErrorMessage } from '@/lib/errors';
import {
  FormError,
  useSettingsAction,
  SettingsSection,
  Toggle,
  useDraftStatus,
  type DraftReporter,
} from './SettingsControls';
import './sync-settings.css';

const emptyDraft = {
  url: '',
  username: '',
  password: '',
  automatic: false,
};
const syncDraftSchema = z
  .object({
    url: z.string().trim(),
    username: z.string(),
    password: z.string(),
    automatic: z.boolean(),
  })
  .superRefine((draft, ctx) => {
    try {
      resolveWebDavFileUrl(draft.url);
    } catch {
      ctx.addIssue({ code: 'custom', path: ['url'], message: 'settings.syncInvalidUrl' });
    }
  });
type SyncDraft = z.infer<typeof syncDraftSchema>;
function draftFromConfig(config?: SyncConfig): SyncDraft {
  if (!config) return { ...emptyDraft };
  return {
    url: config.connection.url,
    username: config.connection.username,
    password: config.connection.password,
    automatic: config.automatic,
  };
}
type SyncOperation = 'auto' | 'push' | 'pull' | 'disconnect' | 'resolve';
export function SyncSettings({ report, localBusy }: { report: DraftReporter; localBusy: boolean }) {
  const { t, i18n } = useTranslation();
  const refresh = useRayTabStore((store) => store.refresh);
  const available =
    typeof browser !== 'undefined' &&
    Boolean(browser.storage?.local && browser.permissions?.request);
  const [confirm, confirmation] = useConfirm();
  const [target, setTarget] = useState<string>();
  const connected = target !== undefined;
  const [editing, setEditing] = useState(false);
  const [permissionUrl, setPermissionUrl] = useState<string>();
  const [needsWebDavMigration, setNeedsWebDavMigration] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadFailure, setLoadFailure] = useState<'invalid' | 'unavailable'>();
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [savedStatus, setStatus] = useState<SyncStatus>({ schemaVersion: 1, conflicts: [] });
  const status: SyncStatus = needsWebDavMigration
    ? { schemaVersion: 1, conflicts: savedStatus.conflicts }
    : savedStatus;
  const copyKeys = status.conflicts.filter((item) => item.applied).map((item) => item.key);
  const recoveryGroupName = useRayTabStore(
    (store) =>
      store.state?.data.groups.find((group) => group.id === status.recovery?.groupId)?.name,
  );
  const form = useForm<SyncDraft>({
    resolver: zodResolver(syncDraftSchema),
    defaultValues: emptyDraft,
  });
  const actions = useSettingsAction<SyncOperation>();
  const [actionError, setActionError] = useState<string>();
  const { isDirty, isSubmitting, errors } = form.formState;
  const busy = isSubmitting || Boolean(actions.pending);
  const formDisabled = localBusy || busy || loading || !available || loadFailure === 'unavailable';
  const url = useWatch({ control: form.control, name: 'url' });
  const needsPermission = permissionUrl === url.trim();
  useDraftStatus('sync', isDirty, busy, report);
  const { reset } = form;
  useEffect(() => {
    let version = 0;
    if (!available) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setLoadFailure(undefined);
    form.clearErrors('root');
    let hasLoaded = false;
    const reload = async () => {
      const request = ++version;
      try {
        const { config, needsWebDavMigration } = await loadSyncSetup();
        const nextStatus: SyncStatus =
          config || needsWebDavMigration
            ? await loadSyncStatus()
            : { schemaVersion: 1, conflicts: [] };
        if (request !== version) return;
        hasLoaded = true;
        setLoadFailure(undefined);
        setStatus(nextStatus);
        setNeedsWebDavMigration(needsWebDavMigration);
        reset(draftFromConfig(config), { keepDirtyValues: true });
        setTarget(config ? syncTarget(config.connection) : undefined);
      } catch (reason) {
        if (request !== version) return;
        if (hasLoaded) {
          toast.error(errorMessage(reason));
          return;
        }
        const invalid =
          reason instanceof InvalidSyncConfigError ||
          (reason instanceof SyncProviderError && reason.code === 'invalid');
        setLoadFailure(invalid ? 'invalid' : 'unavailable');
        if (invalid) setTarget(undefined);
        setEditing(true);
        form.setError('root', { message: errorMessage(reason) });
      } finally {
        if (request === version) setLoading(false);
      }
    };
    void reload();
    const changed: Parameters<typeof browser.storage.onChanged.addListener>[0] = (
      changes,
      area,
    ) => {
      if (area === 'local' && (changes['raytab-sync-status'] || changes['raytab-sync-config']))
        void reload();
    };
    browser.storage.onChanged.addListener(changed);
    return () => {
      version++;
      browser.storage.onChanged.removeListener(changed);
      reset(emptyDraft);
    };
  }, [available, reset, loadAttempt]);
  const run = (
    operation: SyncOperation,
    conflict?: SyncConflict,
    choice: 'local' | 'remote' = 'local',
  ) => {
    const resolveLocally = needsWebDavMigration && operation === 'resolve' && conflict;
    if (formDisabled || (!resolveLocally && (isDirty || !connected))) return;
    const expected = operation === 'push' || operation === 'pull' ? target : undefined;
    void actions.run(operation, async () => {
      setActionError(undefined);
      if (operation === 'disconnect' || operation === 'pull' || operation === 'push') {
        const confirmed = await confirm({
          title: t('settings.syncConfirm.' + operation + '.title'),
          description: t(
            operation === 'disconnect' && copyKeys.length
              ? 'settings.disconnectWithCopies'
              : 'settings.syncConfirm.' + operation + '.description',
            {
              scope: t('settings.syncPublicScope'),
            },
          ),
          confirmText: t('settings.continue'),
          cancelText: t('settings.cancel'),
          variant: 'destructive',
        });
        if (!confirmed) return;
      }
      try {
        if (operation === 'disconnect') {
          await clearSyncConfig({ discardCopyKeys: copyKeys });
          form.reset(emptyDraft);
          setEditing(false);
          setTarget(undefined);
          setStatus({ schemaVersion: 1, conflicts: [] });
        } else {
          if (operation === 'resolve') {
            if (!conflict) return;
            await resolveSyncConflict(conflict, choice);
          } else await synchronize(operation, expected);
          await refresh();
          setStatus(await loadSyncStatus());
        }
        if (operation === 'pull') toast.success(t('settings.backupRestored'));
        else if (operation === 'push') toast.success(t('settings.cloudReplaced'));
        else if (operation === 'resolve' && conflict?.applied === 'remote' && choice === 'local')
          toast.success(t('settings.restoredLocalVersion'));
        else if (resolveLocally) toast.success(t('settings.legacyConflictResolved'));
      } catch (reason) {
        const message = errorMessage(reason);
        setActionError(message);
        toast.error(message);
        try {
          setStatus(await loadSyncStatus());
        } catch (statusReason) {
          toast.error(errorMessage(statusReason));
        }
      }
    });
  };
  function saveConnection(event: React.FormEvent<HTMLFormElement>) {
    if (formDisabled) {
      event.preventDefault();
      return;
    }
    // Firefox requires permissions.request to run in the submit gesture, before RHF awaits validation.
    const checked = needsPermission && syncDraftSchema.safeParse(form.getValues());
    const requested =
      checked && checked.success && checked.data.url === permissionUrl
        ? browser.permissions.request({
            origins: [new URL(checked.data.url).origin + '/*'],
          })
        : undefined;
    void form.handleSubmit(async (draft) => {
      form.clearErrors('root');
      try {
        const origins = [new URL(draft.url).origin + '/*'];
        if (!(await (requested ?? browser.permissions.contains({ origins })))) {
          setPermissionUrl(draft.url);
          form.setError('root', { message: 'settings.syncPermission' });
          return;
        }
        setPermissionUrl(undefined);
        const connection: SyncConnection = {
          type: 'webdav',
          url: draft.url,
          username: draft.username,
          password: draft.password,
        };
        const discardLegacyConflicts = needsWebDavMigration && status.conflicts.length > 0;
        const discardCopies = copyKeys.length > 0 && syncTarget(connection) !== target;
        if (
          (discardLegacyConflicts || discardCopies) &&
          !(await confirm({
            title: t(
              discardLegacyConflicts
                ? 'settings.discardLegacyConflictsTitle'
                : 'settings.changeConnectionTitle',
            ),
            description: t(
              discardLegacyConflicts
                ? 'settings.discardLegacyConflictsHelp'
                : 'settings.changeConnectionWithCopies',
            ),
            confirmText: t('settings.discardLegacyConflicts'),
            cancelText: t('settings.cancel'),
            variant: 'destructive',
          }))
        )
          return;
        await saveSyncConfig(
          {
            connection,
            automatic: draft.automatic,
          },
          { discardLegacyConflicts, discardCopyKeys: copyKeys },
        );
        form.reset(draft);
        setTarget(syncTarget(connection));
        setNeedsWebDavMigration(false);
        setEditing(false);
      } catch (reason) {
        form.setError('root', { message: errorMessage(reason) });
      }
    })(event);
  }
  const renderField = (
    name: 'url' | 'username' | 'password',
    type = 'text',
    placeholder?: string,
  ) => (
    <div className="min-w-0">
      <label>
        {t('settings.' + (name === 'url' ? 'serverAddress' : name))}
        <Input
          type={type}
          {...form.register(name)}
          autoComplete={
            name === 'username' ? 'username' : name === 'password' ? 'current-password' : undefined
          }
          placeholder={placeholder}
          aria-invalid={Boolean(errors[name])}
        />
      </label>
      <FormError error={errors[name]} />
    </div>
  );
  const lastError = storedErrorMessage(status.lastError);
  const showLastError = lastError && lastError !== actionError;
  return (
    <div className="grid min-w-0 gap-4">
      <SettingsSection title={t('settings.sections.connection')}>
        <fieldset disabled={localBusy} className="grid min-w-0 gap-2">
          <section className="grid min-w-0 gap-2" aria-label={t('settings.syncOverview.status')}>
            <div className="sync-overview min-h-11">
              <div className="min-w-0">
                <h2 className="wrap-anywhere text-sm font-semibold">{t('settings.webDavSync')}</h2>
                <p role="status" className="wrap-anywhere text-xs leading-5 text-muted-foreground">
                  {!available ? (
                    t('settings.syncUnavailable')
                  ) : loading ? (
                    t('settings.syncOverview.loading')
                  ) : loadFailure ? (
                    t('settings.syncOverview.loadFailed')
                  ) : !connected ? (
                    <span className="sr-only">{t('settings.syncOverview.notConfigured')}</span>
                  ) : status.lastSuccess ? (
                    t('settings.lastSync', {
                      date: new Date(status.lastSuccess).toLocaleString(i18n.language),
                    })
                  ) : (
                    t('settings.syncOverview.noSuccess')
                  )}
                </p>
              </div>
              {available && (
                <div className="settings-form-actions">
                  {connected && (
                    <Button
                      type="button"
                      size="form-action"
                      disabled={formDisabled || isDirty}
                      onClick={() => run('auto')}
                    >
                      {t(actions.pending === 'auto' ? 'settings.syncing' : 'settings.syncNow')}
                    </Button>
                  )}
                  <Button
                    type="button"
                    size={connected ? 'icon-sm' : 'form-action'}
                    variant="outline"
                    aria-expanded={editing}
                    aria-controls="sync-connection-editor"
                    aria-label={t(
                      connected ? 'settings.manageConnection' : 'settings.configureConnection',
                    )}
                    title={connected ? t('settings.manageConnection') : undefined}
                    disabled={formDisabled || isDirty}
                    onClick={() => setEditing(!editing)}
                  >
                    {connected ? (
                      <Settings2 aria-hidden="true" />
                    ) : (
                      t('settings.configureConnection')
                    )}
                  </Button>
                  {loadFailure && (
                    <Button
                      type="button"
                      size="form-action"
                      variant="outline"
                      onClick={() => setLoadAttempt((value) => value + 1)}
                    >
                      {t('settings.syncOverview.retryLoad')}
                    </Button>
                  )}
                </div>
              )}
            </div>
            {needsWebDavMigration && (
              <p role="status" className="wrap-anywhere text-xs leading-5 text-muted-foreground">
                {t('settings.webDavMigration')}
              </p>
            )}
            {status.recovery && (
              <p role="status" className="wrap-anywhere text-xs leading-5 text-muted-foreground">
                {t('settings.syncRecovered', {
                  sites: status.recovery.sites,
                  folders: status.recovery.folders,
                  group: recoveryGroupName ?? 'Recovered',
                })}
              </p>
            )}
            {connected && isDirty && (
              <p className="wrap-anywhere text-xs leading-5 text-muted-foreground">
                {t('settings.syncDirtyHelp')}
              </p>
            )}
            {(actionError || showLastError || status.nextRetryAt) && (
              <div className="grid gap-1">
                <FormError error={{ message: actionError }} />
                {showLastError && (
                  <p className="wrap-anywhere text-xs text-destructive" role="alert">
                    {lastError}
                  </p>
                )}
                {status.nextRetryAt && (
                  <p className="wrap-anywhere text-xs leading-5 text-muted-foreground">
                    {t('settings.syncRetry', {
                      count: status.retryCount ?? 0,
                      date: new Date(status.nextRetryAt).toLocaleString(i18n.language),
                    })}
                  </p>
                )}
              </div>
            )}
          </section>
          <div
            id="sync-connection-editor"
            hidden={!editing}
            className="border-t border-border pt-4"
          >
            <form
              aria-label={t('settings.sections.connection')}
              className="settings-form grid min-w-0 gap-3.5 text-sm"
              noValidate
              onSubmit={saveConnection}
            >
              <fieldset disabled={formDisabled}>
                {renderField('url', 'url', 'https://dav.jianguoyun.com/dav/')}
                <div className="sync-columns">
                  {renderField('username')}
                  {renderField('password', 'password')}
                </div>
                <div className="grid min-w-0 border-y border-border py-1">
                  <Controller
                    control={form.control}
                    name="automatic"
                    render={({ field }) => (
                      <Toggle
                        label={t('settings.automaticSync')}
                        checked={field.value}
                        onChange={field.onChange}
                        disabled={formDisabled}
                      />
                    )}
                  />
                </div>
                <FormError error={errors.root} />
                <div className="sync-overview">
                  <a
                    href="https://github.com/bbbzi711/RayTab/blob/main/PRIVACY.md"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-xs leading-5 text-muted-foreground underline underline-offset-4"
                  >
                    {t('settings.privacyPolicy')}
                  </a>
                  <div className="settings-form-actions">
                    {!loadFailure && (
                      <Button
                        type="button"
                        size="form-action"
                        variant="ghost"
                        disabled={formDisabled}
                        onClick={() => {
                          form.reset();
                          setPermissionUrl(undefined);
                          setEditing(false);
                        }}
                      >
                        {t('settings.cancel')}
                      </Button>
                    )}
                    <Button type="submit" size="form-action" disabled={formDisabled}>
                      {t(
                        isSubmitting
                          ? 'settings.saving'
                          : needsPermission
                            ? 'settings.authorizeAndSave'
                            : 'settings.saveConnection',
                      )}
                    </Button>
                  </div>
                </div>
              </fieldset>
            </form>
            {connected && (
              <div className="settings-form-actions mt-3 border-t border-border pt-3">
                <Button
                  type="button"
                  variant="outline"
                  size="form-action"
                  disabled={formDisabled || isDirty}
                  onClick={() => run('push')}
                >
                  {t('settings.replaceCloud')}
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="form-action"
                  disabled={formDisabled || isDirty}
                  onClick={() => run('disconnect')}
                >
                  {t('settings.disconnect')}
                </Button>
              </div>
            )}
          </div>
        </fieldset>
      </SettingsSection>
      {status.conflicts.length > 0 && (
        <SyncConflictList
          conflicts={status.conflicts}
          disabled={formDisabled || (isDirty && !needsWebDavMigration)}
          onResolve={(conflict, choice) => run('resolve', conflict, choice)}
        />
      )}
      <fieldset className="min-w-0" disabled={busy || localBusy}>
        <DataSettings
          report={report}
          disabled={busy || localBusy}
          cloudRestore={{
            available: connected && !loading && !isDirty && !loadFailure,
            run: () => run('pull'),
            hint:
              !connected && available && !loading && !loadFailure
                ? t('settings.connectToRestore')
                : undefined,
          }}
        />
      </fieldset>
      {confirmation}
    </div>
  );
}
