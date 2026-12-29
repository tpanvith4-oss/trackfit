import { useCallback, useEffect, useState } from 'react';
import { HeartPulseIcon, SpinnerIcon } from '../../components/icons.jsx';
import { Button } from '../../components/ui/Button.jsx';
import { Card } from '../../components/ui/Card.jsx';
import { ErrorMessage } from '../../components/ui/StatusMessage.jsx';
import {
  autoSyncAppleHealth,
  connectAppleHealth,
  disconnectAppleHealth,
  getLastAppleHealthSync,
  isAppleHealthConnected,
  isAppleHealthSupported,
  openAppleHealthSettings,
  syncAppleHealth,
} from '../../services/appleHealth.js';
import { formatDay, formatTime } from '../../utils/date.js';

/** Apple Health sync for the TrackFit iPhone app. Renders nothing in a browser. */
export function AppleHealthCard({ onSynced }) {
  const supported = isAppleHealthSupported();
  const [connected, setConnected] = useState(false);
  const [lastSync, setLastSync] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    if (!supported) return undefined;
    let active = true;
    (async () => {
      const [isConnected, last] = await Promise.all([isAppleHealthConnected(), getLastAppleHealthSync()]);
      if (!active) return;
      setConnected(isConnected);
      setLastSync(last);
      const result = await autoSyncAppleHealth();
      if (active && result) {
        setLastSync(result.at);
        onSynced?.();
      }
    })();
    return () => {
      active = false;
    };
  }, [supported, onSynced]);

  const run = useCallback(
    async (action) => {
      setBusy(true);
      setError(null);
      try {
        await action();
      } catch (err) {
        setError(err);
      } finally {
        setBusy(false);
      }
    },
    [],
  );

  const handleConnect = () =>
    run(async () => {
      await connectAppleHealth();
      setConnected(true);
      const result = await syncAppleHealth();
      setLastSync(result.at);
      onSynced?.();
    });

  const handleSync = () =>
    run(async () => {
      const result = await syncAppleHealth();
      setLastSync(result.at);
      onSynced?.();
    });

  const handleDisconnect = () =>
    run(async () => {
      await disconnectAppleHealth();
      setConnected(false);
    });

  if (!supported) return null;

  return (
    <Card title="Apple Health" subtitle="Steps and active calories from your iPhone and Watch">
      <div className="space-y-3">
        <div className="flex items-center gap-3">
          <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-rose-500/15 text-rose-300 ring-1 ring-rose-500/30">
            <HeartPulseIcon className="size-5" />
          </span>
          <p className="min-w-0 flex-1 text-sm text-slate-300">
            {connected
              ? lastSync
                ? `Last synced ${formatDay(lastSync)}, ${formatTime(lastSync)}. TrackFit syncs the last 7 days when you open it.`
                : 'Connected. Tap Sync now to bring in the last 7 days.'
              : 'Bring your daily steps and active calories into TrackFit. Apple asks you what to share.'}
          </p>
        </div>

        <ErrorMessage error={error} />

        {connected ? (
          <div className="flex flex-wrap gap-2">
            <Button onClick={handleSync} disabled={busy} className="flex-1">
              {busy && <SpinnerIcon className="size-4" />}
              {busy ? 'Syncing…' : 'Sync now'}
            </Button>
            <Button variant="ghost" className="border border-slate-700" onClick={() => openAppleHealthSettings().catch(() => {})}>
              Health permissions
            </Button>
            <Button variant="ghost" onClick={handleDisconnect} disabled={busy}>
              Stop syncing
            </Button>
          </div>
        ) : (
          <Button onClick={handleConnect} disabled={busy} className="w-full">
            {busy && <SpinnerIcon className="size-4" />}
            {busy ? 'Connecting…' : 'Connect Apple Health'}
          </Button>
        )}
        {connected && (
          <p className="text-xs text-slate-500">
            If nothing shows up, open Health permissions and turn on Steps and Active Energy for TrackFit.
          </p>
        )}
      </div>
    </Card>
  );
}
