import { describe, it, expect } from 'vitest';
import { renderLogMarkdown } from '../safeMarkdown.js';

const PAYLOAD = '<img src=x onerror=window.xss=1>';

function parse(html) {
	const root = document.createElement('div');
	root.innerHTML = html;
	return root;
}

describe('renderLogMarkdown', () => {
	it('shows raw HTML in a log line as text and creates no element from it', () => {
		const root = parse(renderLogMarkdown(`Sequence ${PAYLOAD} aligned`));
		expect(root.querySelectorAll('img').length).toBe(0);
		expect(root.textContent).toContain(PAYLOAD);
	});

	it('escapes block-level HTML as well', () => {
		const root = parse(
			renderLogMarkdown(`<script>window.xss=1</script>\n\n<div onclick="x()">${PAYLOAD}</div>`)
		);
		expect(root.querySelectorAll('script, div, img').length).toBe(0);
		expect(root.textContent).toContain('<script>');
	});

	it('keeps ordinary Markdown formatting', () => {
		const root = parse(renderLogMarkdown('**Status**: `done`\n\n- one\n- two'));
		expect(root.querySelector('strong')?.textContent).toBe('Status');
		expect(root.querySelector('code')?.textContent).toBe('done');
		expect(root.querySelectorAll('li').length).toBe(2);
	});

	it('drops javascript: link targets and keeps https links', () => {
		const bad = parse(renderLogMarkdown('[click](javascript:alert(1))'));
		expect(bad.querySelector('a')).toBeNull();
		expect(bad.textContent).toContain('click');
		const ok = parse(renderLogMarkdown('[docs](https://example.org/a)'));
		expect(ok.querySelector('a')?.getAttribute('href')).toBe('https://example.org/a');
	});

	it('does not turn an image target of an untrusted scheme into an element', () => {
		const root = parse(renderLogMarkdown('![alt](javascript:alert(1))'));
		expect(root.querySelector('img')).toBeNull();
	});
});
