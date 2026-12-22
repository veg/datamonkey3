import { describe, it, expect } from 'vitest';
import {
	DM3_CITATION,
	DM3_CITATION_TEXT,
	DM3_CITATION_BIBTEX,
	DM3_DOI_URL
} from '../lib/config/citation.js';

describe('Datamonkey 3 citation', () => {
	it('prints the reference as the journal gives it', () => {
		expect(DM3_CITATION_TEXT).toBe(
			'Weaver S, Murrell B, Nekrutenko A and Kosakovsky Pond SL (2026) Datamonkey 3: browser-native molecular evolution analysis. Front. Bioinform. 6:1876305. doi: 10.3389/fbinf.2026.1876305'
		);
	});

	it('links the DOI and carries it into BibTeX', () => {
		expect(DM3_DOI_URL).toBe('https://doi.org/10.3389/fbinf.2026.1876305');
		expect(DM3_CITATION_BIBTEX).toContain(`doi     = {${DM3_CITATION.doi}}`);
		expect(DM3_CITATION_BIBTEX).toContain('Kosakovsky Pond, Sergei L.');
	});
});
