# DM2 legacy path map (DRAFT, NOT APPLIED)

**Status: draft for review. Nothing in this directory has been applied to nginx or to any live host.**

`dm2-legacy-paths.map` sets `$dm2_path` to `1` for every URL that must keep going to the legacy
Datamonkey 2 app, following the design in `MIGRATION-PLAN.md` section 5. It is meant to be included at
`http` level, where the `$dm2_path` block in that plan would otherwise go:

    include /etc/nginx/dm2-legacy-paths.map;

The routing map that consumes it (`map "$dm2_path:$dm_cookie" $backend`) is unchanged from the plan.

## What it contains

- Job permalinks and every sub-route of the methods DM3 also serves: `/<method>/<id>`,
  `/<method>/<id>/results`, `/info`, `/log.txt`, `/original_file/...`, `/usage`, and so on.
  Methods: absrel, bgm, busted, contrast_fel, fade, fel, fubar, gard, meme, multihit, nrm, relax, slac.
- The whole of the DM2-only tools: `/difFubar`, `/hivtrace`, `/flea` (including `/flea/api/...`).
- DM2 API and key pages (`/api/v1/...`, `/apikey`, `/keylookup`, `/keysearch/<id>`), information pages
  (`/citations`, `/help`, `/jobqueue`, `/stats`, `/analyses`, ...) and the static mounts that are not in
  `routes.js` (`/assets`, `/fleaupload`, `/uploads`).
- Matching is case-insensitive (`~*`), because Express routing is.

Deliberately not in the map: the bare landing path of a method DM3 also serves (`/fel`, `/meme`, ...).
Those reach DM3, which redirects them to `/?method=<METHOD>` so the method is preselected. `/prime` has
no active route in DM2 (it is commented out in `routes.js`), so it is treated the same way.

## Regenerating

    node scripts/gen-dm2-legacy-map.mjs [path/to/datamonkey-js/config/routes.js]

This rewrites `dm2-legacy-paths.map` and `dm2-routes.txt` (the list of active DM2 routes the map was
derived from). The segment lists live in `src/lib/config/legacyRoutes.js`; the unit test
`src/test/dm2-legacy-map.test.js` checks that the committed map sends every route in that list to DM2
(or that the route is listed in `DM2_DROPPED_SEGMENTS`, currently empty), and, when a DM2 checkout is
available, that the committed list still matches `routes.js`.

## Safety net inside DM3

If a DM2-shaped path reaches DM3 anyway, `src/hooks.server.ts` answers a GET or HEAD with a 302 to the
same path and query on `VITE_LEGACY_DM2_URL` (see `src/lib/config/externalLinks.js`). It does nothing
when that host is the same origin as the request, to avoid a redirect loop.

## Points for the reviewer

- `MIGRATION-PLAN.md` sketches `/(results|jobs)/` as DM2 prefixes. DM2 has no such routes, and DM3 now
  serves `/results/<id>` itself, so they are not in this map.
- A cookie-less visitor to a DM2 permalink is routed by path alone, so a permalink never depends on the
  stage default.
- The nginx `map` regexes use PCRE; the same regexes are exercised in the tests as JavaScript regexes,
  which agree for these simple patterns, but the file should still be run through `nginx -t` on a
  staging host before use.
- Paths served by DM2 that appear nowhere in `routes.js` or `server.js` (for example a reverse proxy
  rule on the current production host) cannot be derived from code and need checking by an admin.
