/**
 * Pick the viewer for a Contrast-FEL result.
 *
 * hyphy-scope gained ContrastFelVisualization after 1.11.0. Until the dependency is bumped to a
 * release that exports it, the namespace has no such member and the FEL viewer is used instead;
 * once it does, this returns the dedicated viewer without any further change here.
 */
export function pickContrastFelViewer(hyphyScope, fallback) {
	return hyphyScope?.ContrastFelVisualization ?? fallback;
}
