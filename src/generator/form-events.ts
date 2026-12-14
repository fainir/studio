import type { SiteDoc } from '@shared/types';
import {
  asksConsent,
  CONSENT_PURPOSE_ATTRS,
  FORM_SUBMITTED_EVENT,
  integrationPurpose,
  purposeIntegrations,
  usableIntegrations,
  type ConsentPurpose
} from '@shared/integrations';

/**
 * Counting the forms the published website sends in its analytics (#3613). A theme's form says a message went, once
 * its service has taken it (never for a failed or refused send, or the quiet drop of a bot's), with a
 * FORM_SUBMITTED_EVENT on the document whose detail names the form (`form`) and may take the promise of a report
 * (`waitUntil`), which the page after sending waits a moment for. This listener, one classic script after the
 * integrations' tags, hears it and calls each added service that takes events (Integration.formEvent), with the form's
 * name and nothing the visitor typed.
 *
 * It is one of the integrations' tags, so on a site that asks for consent there is one for each purpose's services
 * (`purpose`, #5774), which waits with them and runs only once the visitor accepts that purpose; even then it calls a
 * service only while the answer on <html> for its purpose still says yes (it is cleared on a withdrawal, before the page
 * reloads), so a visitor who agreed to Analytics alone sends no ad conversion. A service whose script has not run yet
 * (one loading after the page, or after consent) is waited for half a minute, then left out; a form going on to the page
 * after sending waits a second at most for the reports, so a service still loading then may miss that one. Installed
 * once a document (once a purpose, on a site that asks), it lasts the page's life: moving between the site's pages keeps
 * the document, and a full load starts a new one.
 */
export function formEventsScript(site: Pick<SiteDoc, 'integrations' | 'privacyConsent'>, purpose?: ConsentPurpose): string {
  const asks = asksConsent(site);
  const services = usableIntegrations(purpose ? purposeIntegrations(site, purpose) : site).flatMap(({ integration, settings }) => {
    const event = integration.formEvent?.(settings);
    return event ? [{ ...event, says: CONSENT_PURPOSE_ATTRS[integrationPurpose(integration)] }] : [];
  });
  if (!services.length) return '';
  return `<script>(() => {
	const d = document, mark = Symbol.for('so-form-events${purpose ? `:${purpose}` : ''}');
	if (d[mark]) return;
	d[mark] = true;
	// Each service's call once its script has run, what records a sent form there${asks ? ', and the answer on <html> it goes by' : ''}.
	const services = [
${services.map((s) => `\t\t[() => ${s.ready}, ${s.send}${asks ? `, ${JSON.stringify(s.says)}` : ''}]`).join(',\n')}
	];
	const allowed = (says) => ${asks ? "d.documentElement.getAttribute(says) === 'accept'" : 'true'};
	// Whether a service's script has run, waiting up to half a minute for one still loading.
	const ready = (find) =>
		new Promise((done) => {
			let tries = 0;
			const look = () => (typeof find() === 'function' ? done(true) : ++tries > 120 ? done(false) : setTimeout(look, 250));
			look();
		});
	d.addEventListener(${JSON.stringify(FORM_SUBMITTED_EVENT)}, (event) => {
		const detail = event.detail ?? {};
		const form = typeof detail.form === 'string' ? detail.form.trim().slice(0, 100) : '';
		if (!form) return;
		for (const [find, send, says] of services) {
			if (!allowed(says)) continue;
			// One service failing never stops another, or the form.
			const report = ready(find)
				.then((found) => (found && allowed(says) ? send(form) : undefined))
				.catch(() => {});
			if (typeof detail.waitUntil === 'function') detail.waitUntil(report);
		}
	});
})();</script>`;
}
