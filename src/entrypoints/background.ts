import {
  loadSyncConfig,
  loadSyncStatus,
  SyncBusyError,
  synchronizeAutomatically,
} from '@/sync/core/engine';
import { automaticSyncInterval, nextAutomaticSyncAt } from '@/sync/schedule';

const syncAlarm = 'raytab-sync';
const minute = 60_000;

export default defineBackground(() => {
  let pending = Promise.resolve();
  // Serialize alarm updates so a slow read cannot reschedule a disconnected or replaced connection.
  const refreshAlarm = (checkNow: boolean) => {
    pending = pending
      .then(async () => {
        if (!(await loadSyncConfig())?.automatic) {
          await browser.alarms.clear(syncAlarm);
          return;
        }
        const status = await loadSyncStatus();
        if (status.automaticPaused) {
          await browser.alarms.clear(syncAlarm);
          return;
        }
        const due = nextAutomaticSyncAt(status);
        const now = Date.now();
        if (due > now) {
          await browser.alarms.create(syncAlarm, { when: due });
          return;
        }
        if (!checkNow) {
          // Coalesce configuration and status changes into one initial alarm.
          const when = now + minute;
          const existing = await browser.alarms.get(syncAlarm);
          if (
            existing &&
            !existing.periodInMinutes &&
            existing.scheduledTime > now &&
            existing.scheduledTime <= when
          )
            return;
          await browser.alarms.create(syncAlarm, { when });
          return;
        }
        // Keep a wake-up if the worker exits during synchronization.
        // A success or recorded failure immediately replaces it with the daily or retry deadline.
        await browser.alarms.create(syncAlarm, { when: now + automaticSyncInterval });
        try {
          await synchronizeAutomatically();
        } catch (error) {
          if (!(error instanceof SyncBusyError)) throw error;
          // Lock contention is local: this attempt has sent no request.
          await browser.alarms.create(syncAlarm, { when: Date.now() + minute });
        }
      })
      .catch((error: unknown) => {
        if (!(error instanceof SyncBusyError))
          console.error('RayTab automatic sync failed. Check the sync status in settings.');
      });
    return pending;
  };
  browser.runtime.onInstalled.addListener(() => {
    console.info('RayTab is ready.');
    return refreshAlarm(true);
  });
  browser.runtime.onStartup.addListener(() => refreshAlarm(true));
  browser.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && (changes['raytab-sync-config'] || changes['raytab-sync-status']))
      return refreshAlarm(false);
  });
  browser.commands.onCommand.addListener((command) => {
    if (command === 'open-raytab')
      void browser.tabs.create({ url: browser.runtime.getURL('/newtab.html') });
  });
  browser.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === syncAlarm) return refreshAlarm(true);
  });
});
