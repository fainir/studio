/** Shared by App settings and the font library. Switching panels or closing a dialog leaves downloads running. */
import { useEffect, useState } from 'react';
import { create } from 'zustand';
import { downloadKey, type AppDownload, type DownloadProgress, type SavedFont } from '@shared/downloads';
import { api, errorText, toast } from '../store';
import { editorI18n } from './i18n';

type DownloadJob = DownloadProgress & {
  name: string;
  state: 'running' | 'canceling' | 'removing' | 'failed';
  message?: string;
};

type Downloads = { jobs: ReadonlyMap<string, DownloadJob>; fontRevision: number; previewRevision: number };
export const useDownloads = create<Downloads>(() => ({ jobs: new Map(), fontRevision: 0, previewRevision: 0 }));

function update(key: string, job: DownloadJob | null, changed?: AppDownload['kind']) {
  const state = useDownloads.getState();
  const jobs = new Map(state.jobs);
  if (job) jobs.set(key, job);
  else jobs.delete(key);
  useDownloads.setState({
    jobs,
    fontRevision: state.fontRevision + Number(changed === 'font'),
    previewRevision: state.previewRevision + Number(changed === 'previews')
  });
}

export function dismissDownload(item: AppDownload) {
  const key = downloadKey(item);
  if (useDownloads.getState().jobs.get(key)?.state === 'failed') update(key, null);
}

export async function startDownload(item: AppDownload, name: string, remove = false) {
  const key = downloadKey(item);
  const previous = useDownloads.getState().jobs.get(key);
  if (previous && previous.state !== 'failed') return;
  const job: DownloadJob = { item, name, state: remove ? 'removing' : 'running', done: 0, total: 0 };
  update(key, job);
  let off: (() => void) | undefined;
  try {
    off = api.on('app:downloadProgress', (p) => {
      const current = useDownloads.getState().jobs.get(key);
      if (current && key === downloadKey(p.item)) update(key, { ...current, ...p });
    });
    const result = await (remove && item.kind !== 'tools' ? api.app.removeDownload(item) : api.app.download(item));
    if (!result.ok && !result.canceled) update(key, { ...job, state: 'failed', message: result.message });
    else {
      update(key, null, result.ok ? item.kind : undefined);
      if (result.ok && !remove) {
        if (item.kind === 'font') toast(editorI18n.translate('settings.downloads.fontToast', { name }), 'info');
        if (item.kind === 'tools') toast(editorI18n.translate('settings.downloads.toolsToast'), 'info');
        if (item.kind === 'previews') toast(editorI18n.translate('settings.downloads.previewToast', { name }), 'info');
      }
    }
  } catch (e) {
    update(key, { ...job, state: 'failed', message: errorText(e) });
  } finally {
    off?.();
  }
}

export async function cancelDownload(item: AppDownload) {
  const key = downloadKey(item);
  const current = useDownloads.getState().jobs.get(key);
  if (current?.state !== 'running') return;
  update(key, { ...current, state: 'canceling' });
  try {
    await api.app.cancelDownload(item);
  } catch {
    const job = useDownloads.getState().jobs.get(key);
    if (job?.state === 'canceling') update(key, { ...job, state: 'running' });
  }
}

export function useSavedFonts() {
  const revision = useDownloads((s) => s.fontRevision);
  const [fonts, setFonts] = useState<SavedFont[]>([]);
  const [error, setError] = useState(false);
  useEffect(() => {
    let gone = false;
    void Promise.resolve()
      .then(() => api.app.savedFonts())
      .then(
        (saved) => {
          if (!gone) {
            setFonts(saved);
            setError(false);
          }
        },
        () => !gone && setError(true)
      );
    return () => {
      gone = true;
    };
  }, [revision]);
  return { fonts, error };
}
