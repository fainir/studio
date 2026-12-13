// Welcome and the editor open the same dialog. Keep its styles in their original place in the cascade and load the
// panels the first time someone asks for them, as with the editor's other deferred dialogs (panels/Deferred.tsx).
import '../panels/SettingsModal.css';
import { Settings } from 'lucide-react';
import { deferred, type DeferredLoad } from '../lib/deferred';
import { useI18n } from '../lib/i18n';
import { Loading } from '../panels/DialogSkeleton';
import { setState } from '../store';
import { Modal } from './ui';

function LoadingSettings({ load }: { load: DeferredLoad }) {
  const { t } = useI18n('settings');
  // Keep the dialog its full size, and let Escape close it even before the first panel has loaded.
  return (
    <Modal title={t('title')} icon={<Settings />} closeLabel={t('foot.close')} onClose={() => setState({ modal: null })}>
      <div className="settings-body">
        <Loading load={load} />
      </div>
    </Modal>
  );
}

export const SettingsModal = deferred(
  () => import('../panels/SettingsModal').then((m) => m.SettingsModal),
  (_p, load) => <LoadingSettings load={load} />,
  { dialog: true }
);
