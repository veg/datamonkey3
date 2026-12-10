#!/usr/bin/env node
/**
 * Regenerate deploy/nginx/dm2-legacy-paths.map and deploy/nginx/dm2-routes.txt from the DM2 route
 * table. Usage: node scripts/gen-dm2-legacy-map.mjs [path/to/datamonkey-js/config/routes.js]
 * The path may also come from DM2_ROUTES_JS. Writes only inside deploy/nginx.
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { homedir } from 'node:os';
import { parseRoutes, renderMap, renderRouteList } from './dm2-legacy-routes.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const routesPath =
	process.argv[2] ||
	process.env.DM2_ROUTES_JS ||
	join(homedir(), 'projects/programming/datamonkey-js/config/routes.js');

const routes = parseRoutes(readFileSync(routesPath, 'utf8'));
const outDir = join(root, 'deploy/nginx');
mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, 'dm2-legacy-paths.map'), renderMap());
writeFileSync(join(outDir, 'dm2-routes.txt'), renderRouteList(routes));
console.log(`${routes.length} routes read from ${routesPath}; wrote deploy/nginx/`);
