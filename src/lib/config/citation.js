/**
 * How to cite Datamonkey 3. One source for the /cite page, the footer and the API documentation;
 * README.md and CITATION.cff repeat it for readers of the repository.
 */

export const DM3_CITATION = {
	authors: 'Weaver S, Murrell B, Nekrutenko A and Kosakovsky Pond SL',
	year: 2026,
	title: 'Datamonkey 3: browser-native molecular evolution analysis',
	journal: 'Front. Bioinform.',
	journalFull: 'Frontiers in Bioinformatics',
	volume: '6',
	article: '1876305',
	doi: '10.3389/fbinf.2026.1876305',
	url: 'https://www.frontiersin.org/journals/bioinformatics/articles/10.3389/fbinf.2026.1876305/full'
};

export const DM3_DOI_URL = `https://doi.org/${DM3_CITATION.doi}`;

/** The reference as the journal prints it. */
export const DM3_CITATION_TEXT =
	`${DM3_CITATION.authors} (${DM3_CITATION.year}) ${DM3_CITATION.title}. ` +
	`${DM3_CITATION.journal} ${DM3_CITATION.volume}:${DM3_CITATION.article}. doi: ${DM3_CITATION.doi}`;

export const DM3_CITATION_BIBTEX = `@article{weaver2026datamonkey3,
  author  = {Weaver, Steven and Murrell, Ben and Nekrutenko, Anton and Kosakovsky Pond, Sergei L.},
  title   = {Datamonkey 3: browser-native molecular evolution analysis},
  journal = {${DM3_CITATION.journalFull}},
  year    = {${DM3_CITATION.year}},
  volume  = {${DM3_CITATION.volume}},
  pages   = {${DM3_CITATION.article}},
  doi     = {${DM3_CITATION.doi}}
}`;
