import type { ExternalLink } from '@shared/links';
import { api, confirmDialog } from '../store';
import { editorI18n } from './i18n';

/**
 * Open a link outside the app once the person has seen where it goes: a web page in the browser, an address in the
 * email app, a number in the phone app. The link may come from somewhere the editor doesn't control (the previewed
 * site, the model's reply), so the confirmation shows its real target, whatever words it was shown as. `key` lets what
 * asked take the question back as it closes (withdrawConfirm).
 */
export function confirmOpenExternal(link: ExternalLink, key?: string): void {
  // The phone button opens the phone app; it never places the call itself.
  const ask = {
    title: editorI18n.translate(`app.outside.${link.kind}.title`),
    body: editorI18n.translate(`app.outside.${link.kind}.body`),
    confirmLabel: editorI18n.translate(`app.outside.${link.kind}.open`),
    cancelLabel: editorI18n.translate('app.outside.cancel'),
    closeLabel: editorI18n.translate('app.outside.close')
  };
  const web = link.kind === 'web' ? { confirmExternal: true } : {};
  void confirmDialog({ ...ask, ...web, subject: link.target, subjectKind: link.kind, icon: link.kind, key }).then(
    (ok) => ok === true && void api.app.openExternal(link.href)
  );
}
