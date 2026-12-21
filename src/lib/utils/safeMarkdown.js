import { Marked } from 'marked';

// Job log lines are rendered as Markdown. They echo values from the input and the result
// (sequence names, file names, branch names), so raw HTML in them must never reach the DOM.
// This instance renders raw HTML as visible text and only keeps links with a safe scheme.

const escapeHtml = (s) =>
	String(s ?? '')
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;')
		.replace(/'/g, '&#39;');

const SAFE_HREF = /^(https?:|mailto:|#|\/|\.\/|\.\.\/)/i;

const safeMarked = new Marked({ gfm: true, breaks: true });
safeMarked.use({
	renderer: {
		html(token) {
			return escapeHtml(token.text ?? token.raw ?? '');
		},
		link({ href, title, tokens }) {
			const inner = this.parser.parseInline(tokens);
			if (!SAFE_HREF.test(href ?? '')) return inner;
			const titleAttr = title ? ` title="${escapeHtml(title)}"` : '';
			return `<a href="${escapeHtml(href)}"${titleAttr}>${inner}</a>`;
		},
		image({ href, text }) {
			return SAFE_HREF.test(href ?? '')
				? `<img src="${escapeHtml(href)}" alt="${escapeHtml(text)}">`
				: escapeHtml(text);
		}
	}
});

/** Render a log message as Markdown with raw HTML escaped. */
export function renderLogMarkdown(message) {
	return safeMarked.parse(String(message ?? ''), { async: false });
}
