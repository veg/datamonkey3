/**
 * FADE parameter contract, and the browser argv.
 *
 * The backend reads params.job through app/fade/descriptor.js, which takes the model and the
 * posterior method as DM2's numeric form ids (looked up in app/model.js) and falls back to `model`
 * and `method` for names. Before FADE was enabled the runner sent only analysis_type and gencodeid,
 * so every option the user set was dropped and the descriptor's defaults ran. The descriptor's
 * lookup tables are mirrored here so the test fails if the runner starts sending a name under a
 * key that expects an id.
 */
import { describe, it, expect, vi } from 'vitest';
import { backendAnalysisRunner } from '../lib/services/BackendAnalysisRunner.js';
import { METHOD_ADVANCED_OPTIONS } from '../lib/config/methodAdvancedOptions.js';
import { dataTypesForMethod } from '../lib/utils/dataType.js';
import { readFileSync } from 'node:fs';

const prep = (config = {}) => backendAnalysisRunner.prepareAnalysisParameters('fade', config);

// The defaults the selector would store for FADE.
const defaults = () =>
	Object.fromEntries(Object.entries(METHOD_ADVANCED_OPTIONS.fade).map(([k, c]) => [k, c.default]));

describe('FADE backend parameters', () => {
	it('sends every user option under the keys the descriptor reads', () => {
		const p = prep({
			branchesToTest: 'Internal',
			model: 'WAG',
			posteriorMethod: 'Metropolis-Hastings',
			grid: 30,
			chains: 3,
			chainLength: 1000000,
			burnIn: 250000,
			samples: 200,
			concentrationParameter: 0.25
		});
		expect(p).toMatchObject({
			analysis_type: 'fade',
			branches: 'Internal',
			model: 'WAG',
			method: 'Metropolis-Hastings',
			number_of_grid_points: 30,
			number_of_mcmc_chains: 3,
			length_of_each_chain: 1000000,
			number_of_burn_in_samples: 250000,
			number_of_samples: 200,
			concentration_of_dirichlet_prior: 0.25
		});
	});

	it('does not put a name under a key the descriptor resolves as a numeric id', () => {
		const p = prep({ model: 'WAG', posteriorMethod: 'Collapsed-Gibbs' });
		expect(p).not.toHaveProperty('substitution_model');
		expect(p).not.toHaveProperty('posterior_estimation_method');
	});

	it('sends the selector defaults, which match DM2 and FADE.bf', () => {
		const p = prep(defaults());
		expect(p).toMatchObject({
			branches: 'All',
			model: 'LG',
			method: 'Variational-Bayes',
			number_of_grid_points: 20,
			number_of_mcmc_chains: 5,
			length_of_each_chain: 2000000,
			number_of_burn_in_samples: 1000000,
			number_of_samples: 100,
			concentration_of_dirichlet_prior: 0.5
		});
	});

	it('offers the models and estimation methods FADE.bf accepts', () => {
		// models.protein.empirical_models plus GTR; terms.fade.methods
		expect(METHOD_ADVANCED_OPTIONS.fade.model.options).toEqual([
			'LG',
			'WAG',
			'JTT',
			'JC69',
			'mtMet',
			'mtVer',
			'mtInv',
			'gcpREV',
			'HIVBm',
			'HIVWm',
			'GTR'
		]);
		expect(METHOD_ADVANCED_OPTIONS.fade.posteriorMethod.options).toEqual([
			'Variational-Bayes',
			'Collapsed-Gibbs',
			'Metropolis-Hastings'
		]);
	});

	it('rejects burn-in outside 5%-95% of the chain, and samples beyond the post-burn-in chain', () => {
		const mh = { posteriorMethod: 'Metropolis-Hastings', chainLength: 1000000 };
		expect(() => prep({ ...mh, burnIn: 10000 })).toThrow(/burn-in/);
		expect(() => prep({ ...mh, burnIn: 990000 })).toThrow(/burn-in/);
		expect(() => prep({ ...mh, burnIn: 500000, samples: 600000 })).toThrow(/samples/);
		expect(() => prep({ ...mh, burnIn: 500000, samples: 100 })).not.toThrow();
	});

	it('does not check chain settings for Variational Bayes, which ignores them', () => {
		expect(() => prep({ posteriorMethod: 'Variational-Bayes', burnIn: 1 })).not.toThrow();
	});

	it('is offered, and only for protein', () => {
		const src = readFileSync('src/lib/MethodSelector.svelte', 'utf8');
		const entry = src.slice(src.indexOf('fade: {'));
		expect(entry.slice(0, entry.indexOf('}'))).toMatch(/supported: true/);
		expect(dataTypesForMethod('fade')).toEqual(['protein']);
	});
});
