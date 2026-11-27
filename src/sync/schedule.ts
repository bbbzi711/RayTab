export const automaticSyncInterval = 24 * 60 * 60 * 1000;

export function nextAutomaticSyncAt(status: { lastSuccess?: string; nextRetryAt?: string }) {
  const lastSuccess = Date.parse(status.lastSuccess ?? '');
  const retry = Date.parse(status.nextRetryAt ?? '');
  return Math.max(
    Number.isFinite(lastSuccess) ? lastSuccess + automaticSyncInterval : 0,
    Number.isFinite(retry) ? retry : 0,
  );
}
