/**
 * A stand-in for Hyvor Talk's embed module (#5799), for tests of its client: it defines `<hyvor-talk-comments>` as the
 * service's documentation describes it, as far as the client depends on it. It draws the thread its `page-id` names once
 * connected (with `loading="manual"`, once `load()` is called), and moves its `colors` in place.
 */
export const HYVOR_TALK_EMBED = `customElements.define(
	'hyvor-talk-comments',
	class extends HTMLElement {
		static observedAttributes = ['colors'];
		connectedCallback() {
			if (this.getAttribute('loading') !== 'manual') this.load();
		}
		attributeChangedCallback() {
			if (this.drawn) this.drawn.dataset.theme = this.getAttribute('colors');
		}
		load() {
			this.drawn = this.appendChild(document.createElement('p'));
			this.drawn.dataset.theme = this.getAttribute('colors');
			this.drawn.textContent = 'Comments of ' + this.getAttribute('page-id') + ' for ' + this.getAttribute('website-id');
		}
	}
);
export {};
`;
