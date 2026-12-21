/**
 * Pick the viewer for an NRM result.
 *
 * hyphy-scope gained NrmVisualization after 1.11.0. Until the dependency is bumped to a release
 * that exports it, the namespace has no such member and this returns null, which makes the result
 * page show the raw JSON document as before; once it does, the dedicated viewer is used without
 * any further change here.
 */
export function pickNrmViewer(hyphyScope) {
	return hyphyScope?.NrmVisualization ?? null;
}
