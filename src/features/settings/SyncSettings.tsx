import { useEffect, useMemo, useState } from 'react';
import { Controller, useForm, useWatch } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from '@/lib/zod';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Settings2 } from 'lucide-react';
import { DataSettings } from './DataSettings';
import { SyncConflictList, isEncryptedConflict } from './SyncConflictList';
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
  automatic: true,
  includePrivate: false,
  privatePassword: '',
};
export const createSyncDraftSchema = (privateLocked: boolean, privateProtected = privateLocked) =>
  z
    .object({
      url: z.string().trim(),
      username: z.string(),
      password: z.string(),
      automatic: z.boolean(),
      includePrivate: z.boolean(),
      privatePassword: z.string(),
    })
    .superRefine((draft, ctx) => {
      try {
        resolveWebDavFileUrl(draft.url);
      } catch {
        ctx.addIssue({ code: 'custom', path: ['url'], message: 'settings.syncInvalidUrl' });
      }
      if (draft.includePrivate && privateProtected && privateLocked)
        ctx.addIssue({
          code: 'custom',
          path: ['privatePassword'],
          message: 'settings.unlockPrivateForSync',
        });
      else if (draft.includePrivate && draft.privatePassword.length < 6)
        ctx.addIssue({
          code: 'custom',
          path: ['privatePassword'],
          message: 'settings.passwordLength',
        });
    });
type SyncDraft = z.infer<ReturnType<typeof createSyncDraftSchema>>;
function draftFromConfig(config?: SyncConfig): SyncDraft {
  if (!config) return { ...emptyDraft };
  return {
    url: config.connection.url,
    username: config.connection.username,
    password: config.connection.password,
    automatic: config.automatic,
    includePrivate: config.includePrivate,
    privatePassword: config.privatePassword ?? '',
  };
}
const actionSchema = z.object({
  operation: z.enum(['auto', 'push', 'pull', 'disconnect', 'resolve']),
  choice: z.enum(['local', 'remote']),
  conflict: z.custom<SyncConflict>().optional(),
});
export function SyncSettings({ report, localBusy }: { report: DraftReporter; localBusy: boolean }) {
  const { t, i18n } = useTranslation();
  const refresh = useRayTabStore((store) => store.refresh);
  const locked = useRayTabStore((store) => store.state?.privateSecurity.locked);
  const protectedPrivate = useRayTabStore((store) => store.state?.privateSecurity.protected);
  const available =
    typeof browser !== 'undefined' &&
    Boolean(browser.storage?.local && browser.permissions?.request);
  const [confirm, confirmation] = useConfirm();
  const [connectionInfo, setConnectionInfo] = useState<{
    target: string;
    automatic: boolean;
    includePrivate: boolean;
    hasSyncPassword: boolean;
  } | null>(null);
  const connected = connectionInfo !== null;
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
      store.state?.spaces.normal.groups.find((group) => group.id === status.recovery?.groupId)
        ?.name,
  );
  const syncDraftSchema = useMemo(
    () => createSyncDraftSchema(Boolean(locked), Boolean(protectedPrivate)),
    [locked, protectedPrivate],
  );
  const form = useForm<SyncDraft>({
    resolver: zodResolver(syncDraftSchema),
    defaultValues: emptyDraft,
  });
  const actions = useForm<z.infer<typeof actionSchema>>({
    resolver: zodResolver(actionSchema),
    defaultValues: { operation: 'auto', choice: 'local' },
  });
  const { isDirty, isSubmitting, errors } = form.formState;
  const busy = isSubmitting || actions.formState.isSubmitting;
  const formDisabled = localBusy || busy || loading || !available || loadFailure === 'unavailable';
  const includePrivate = useWatch({ control: form.control, name: 'includePrivate' });
  const url = useWatch({ control: form.control, name: 'url' });
  const needsPermission = permissionUrl === url.trim();
  useDraftStatus('sync', isDirty, busy, report);
  const { reset, resetField } = form;
  useEffect(() => {
    let mounted = true;
    let loadVersion = 0;
    if (!available) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setLoadFailure(undefined);
    form.clearErrors('root');
    const reload = async () => {
      const version = ++loadVersion;
      let setup: Awaited<ReturnType<typeof loadSyncSetup>>;
      let nextStatus: SyncStatus;
      try {
        setup = await loadSyncSetup();
        nextStatus =
          setup.config || setup.needsWebDavMigration
            ? await loadSyncStatus()
            : { schemaVersion: 1, conflicts: [] };
      } catch (reason) {
        if (mounted && version === loadVersion) throw reason;
        return;
      }
      if (!mounted || version !== loadVersion) return;
      setLoadFailure(undefined);
      setStatus(nextStatus);
      setNeedsWebDavMigration(setup.needsWebDavMigration);
      const { config } = setup;
      const values = draftFromConfig(config);
      if (useRayTabStore.getState().state?.privateSecurity.locked) values.privatePassword = '';
      reset(values, { keepDirtyValues: true });
      if (useRayTabStore.getState().state?.privateSecurity.locked)
        resetField('privatePassword', { defaultValue: '' });
      setConnectionInfo(
        config
          ? {
              target: syncTarget(config.connection),
              automatic: config.automatic,
              includePrivate: config.includePrivate,
              hasSyncPassword: Boolean(config.privatePassword),
            }
          : null,
      );
    };
    void reload()
      .catch((reason: unknown) => {
        if (mounted) {
          const invalid =
            reason instanceof InvalidSyncConfigError ||
            (reason instanceof SyncProviderError && reason.code === 'invalid');
          setLoadFailure(invalid ? 'invalid' : 'unavailable');
          if (invalid) setConnectionInfo(null);
          setEditing(true);
          form.setError('root', { message: errorMessage(reason) });
        }
      })
      .finally(() => {
        if (mounted) setLoading(false);
      });
    const refreshConnection = () => {
      void reload().catch((reason: unknown) => {
        if (mounted) toast.error(errorMessage(reason));
      });
    };
    const changed: Parameters<typeof browser.storage.onChanged.addListener>[0] = (
      changes,
      area,
    ) => {
      if (
        (area === 'local' && (changes['raytab-sync-status'] || changes['raytab-sync-config'])) ||
        (area === 'session' && changes['raytab-sync-private-password'])
      )
        refreshConnection();
    };
    const unsubscribe = useRayTabStore.subscribe((store, previous) => {
      if (store.state?.privateSecurity.locked !== previous.state?.privateSecurity.locked) {
        if (store.state?.privateSecurity.locked)
          resetField('privatePassword', { defaultValue: '' });
        refreshConnection();
      }
    });
    browser.storage.onChanged.addListener(changed);
    return () => {
      mounted = false;
      unsubscribe();
      browser.storage.onChanged.removeListener(changed);
      reset(emptyDraft);
    };
  }, [available, reset, resetField, loadAttempt]);
  const run = (
    operation: z.infer<typeof actionSchema>['operation'],
    conflict?: SyncConflict,
    choice: 'local' | 'remote' = 'local',
  ) => {
    const resolveLocally =
      needsWebDavMigration && operation === 'resolve' && conflict && !isEncryptedConflict(conflict);
    if (formDisabled || (!resolveLocally && (isDirty || !connectionInfo))) return;
    const expected =
      connectionInfo && (operation === 'push' || operation === 'pull')
        ? { target: connectionInfo.target, includePrivate: connectionInfo.includePrivate }
        : undefined;
    actions.setValue('operation', operation);
    actions.setValue('conflict', conflict);
    actions.setValue('choice', choice);
    void actions.handleSubmit(async (values) => {
      actions.clearErrors();
      if (
        values.operation === 'disconnect' ||
        values.operation === 'pull' ||
        values.operation === 'push'
      ) {
        const confirmed = await confirm({
          title: t('settings.syncConfirm.' + values.operation + '.title'),
          description: t(
            values.operation === 'disconnect' && copyKeys.length
              ? 'settings.disconnectWithCopies'
              : 'settings.syncConfirm.' + values.operation + '.description',
            {
              scope: t(
                connectionInfo?.includePrivate
                  ? 'settings.syncFullScope'
                  : 'settings.syncPublicScope',
              ),
            },
          ),
          confirmText: t('settings.continue'),
          cancelText: t('settings.cancel'),
          variant: 'destructive',
        });
        if (!confirmed) return;
      }
      try {
        if (values.operation === 'disconnect') {
          await clearSyncConfig({ discardCopyKeys: copyKeys });
          form.reset(emptyDraft);
          setEditing(false);
          setConnectionInfo(null);
          setStatus({ schemaVersion: 1, conflicts: [] });
        } else if (values.operation === 'resolve' && values.conflict) {
          await resolveSyncConflict(values.conflict, values.choice);
          await refresh();
          setStatus(await loadSyncStatus());
        } else if (
          values.operation === 'auto' ||
          values.operation === 'pull' ||
          values.operation === 'push'
        ) {
          await synchronize(values.operation, expected);
          await refresh();
          setStatus(await loadSyncStatus());
        }
        if (values.operation === 'pull') toast.success(t('settings.backupRestored'));
        else if (values.operation === 'push') toast.success(t('settings.cloudReplaced'));
        else if (
          values.operation === 'resolve' &&
          values.conflict?.applied === 'remote' &&
          values.choice === 'local'
        )
          toast.success(t('settings.restoredLocalVersion'));
        else if (resolveLocally) toast.success(t('settings.legacyConflictResolved'));
      } catch (reason) {
        actions.setError('root', { message: errorMessage(reason) });
        toast.error(errorMessage(reason));
        try {
          setStatus(await loadSyncStatus());
        } catch (statusReason) {
          toast.error(errorMessage(statusReason));
        }
      }
    })();
  };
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
  const encryptedSyncHint =
    connectionInfo?.includePrivate &&
    (locked
      ? connectionInfo.automatic
        ? 'settings.syncEncryptedLockedAutomatic'
        : 'settings.syncEncryptedLocked'
      : !connectionInfo.hasSyncPassword
        ? 'settings.syncEncryptedNeedsPassword'
        : undefined);
  const actionError = actions.formState.errors.root;
  const lastError = storedErrorMessage(status.lastError);
  const showLastError = lastError && lastError !== actionError?.message;
  return (
    <div className="grid min-w-0 gap-5">
      <SettingsSection>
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
                      {t(
                        actions.formState.isSubmitting && actions.getValues('operation') === 'auto'
                          ? 'settings.syncing'
                          : 'settings.syncNow',
                      )}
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
            {encryptedSyncHint && !(editing && locked) && (
              <p role="status" className="wrap-anywhere text-xs text-muted-foreground">
                {t(encryptedSyncHint)}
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
            {(actionError?.message || showLastError || status.nextRetryAt) && (
              <div className="grid gap-1">
                <FormError error={actionError} />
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
              onSubmit={(event) => {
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
                    const discardLegacyConflicts =
                      needsWebDavMigration && status.conflicts.length > 0;
                    const discardCopies =
                      copyKeys.length > 0 && syncTarget(connection) !== connectionInfo?.target;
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
                    if (
                      draft.includePrivate &&
                      useRayTabStore.getState().state?.privateSecurity.locked
                    ) {
                      form.setError('root', { message: 'settings.unlockPrivateForSync' });
                      return;
                    }
                    await saveSyncConfig(
                      {
                        connection,
                        automatic: draft.automatic,
                        includePrivate: draft.includePrivate,
                        privatePassword: draft.includePrivate ? draft.privatePassword : undefined,
                      },
                      { discardLegacyConflicts, discardCopyKeys: copyKeys },
                    );
                    form.reset({
                      ...draft,
                      privatePassword:
                        draft.includePrivate &&
                        !useRayTabStore.getState().state?.privateSecurity.locked
                          ? draft.privatePassword
                          : '',
                    });
                    setConnectionInfo({
                      target: syncTarget(connection),
                      automatic: draft.automatic,
                      includePrivate: draft.includePrivate,
                      hasSyncPassword: draft.includePrivate && Boolean(draft.privatePassword),
                    });
                    setNeedsWebDavMigration(false);
                    setEditing(false);
                  } catch (reason) {
                    form.setError('root', { message: errorMessage(reason) });
                  }
                })(event);
              }}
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
                  <Controller
                    control={form.control}
                    name="includePrivate"
                    render={({ field }) => (
                      <Toggle
                        label={t('settings.includePrivate')}
                        checked={field.value}
                        onChange={field.onChange}
                        disabled={formDisabled || (locked && !field.value)}
                      />
                    )}
                  />
                  {locked && !errors.privatePassword && (
                    <p className="wrap-anywhere text-xs leading-5 text-muted-foreground">
                      {t('settings.unlockPrivateForSync')}
                    </p>
                  )}
                  {includePrivate && (
                    <div className="min-w-0 pb-2">
                      <label>
                        {t('settings.privateSyncPassword')}
                        <Input
                          type="password"
                          autoComplete="new-password"
                          {...form.register('privatePassword')}
                          aria-invalid={Boolean(errors.privatePassword)}
                          disabled={locked}
                        />
                      </label>
                      <FormError error={errors.privatePassword} />
                    </div>
                  )}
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
                    <Button
                      type="submit"
                      size="form-action"
                      disabled={formDisabled || (locked && includePrivate)}
                    >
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
          needsMigration={needsWebDavMigration}
          privateRestoreUnavailable={locked || !connectionInfo?.hasSyncPassword}
          onResolve={(conflict, choice) => run('resolve', conflict, choice)}
          onSync={() => run('auto')}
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
