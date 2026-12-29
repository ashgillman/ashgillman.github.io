# Development and publishing

The checked-in post sources are authoritative. Write new posts in Org or
Markdown under `_posts/`; the build never edits those files. An Org post is
exported to Jekyll-compatible HTML during the build. When an Org and Markdown
file have the same basename, the Markdown file is retained as the canonical
source for that post.

Use the pinned Nix environment for every local build:

```sh
nix develop
bin/build-site
bin/serve-site
```

Each build writes to a new ignored `.site-build.*` directory and never deletes
or reuses an existing directory. `bin/serve-site` starts a local preview at
`http://localhost:4000`. It watches the generated staging tree; after changing
an Org file, stop it and run the command again so the post is exported before
Jekyll reloads it.

The Resources links stay on the current host.
To include the separate projects in a local preview, run `npm run build` in Physicists’ Paper and `nix develop -c scripts/build-site.sh /path/to/teap-build` in TEAP Topic 2.1.
Point the preview at the built output of each project you want to include:

```sh
PHYSICISTS_PAPER_PREVIEW_DIR=/path/to/physicists-paper/dist \
TEAP_PREVIEW_DIR=/path/to/teap-build/site \
  nix develop -c bin/serve-site
```

Restart the preview after rebuilding a resource to copy the latest output into the staging tree.

GitHub Actions runs the same `bin/build-site` command on each pull request and
deploys the generated `_site` directory only after a push to `master`.

## Brewing posts

Write beer posts under `_posts/` and include `beer` in their front-matter tags, for example `tags: [beer, brewday, saison]`.
The Brews page at `/brews/` automatically lists these posts in reverse chronological order.
The main landing page excludes posts tagged `beer`.
Individual post URLs and the site-wide RSS feed continue to include brewing posts.

### Importing Brewer's Friend sessions

The versioned source for imported sessions is `_data/brew_sessions.json`.
Each site build generates one beer post per session in the staging tree.
The generated posts use the recipe attached to the session, the original notes and dated comments, and the fermentation log.
Brew session notes omit the Brewer's Friend editor introduction, empty ingredient placeholders and lists that duplicate the recipe.
Ingredient lists that differ from the recipe are retained alongside any custom notes.
Brew-session IDs keep split batches separate and let a later import refresh the same records.

To capture a fresh archive, use the optional browser script with Playwright.
Keep the raw archive and the browser tooling outside the repository.

```sh
brew_capture_tools="$(mktemp -d)"
npm install --prefix "$brew_capture_tools" playwright
"$brew_capture_tools/node_modules/.bin/playwright" install chromium
NODE_PATH="$brew_capture_tools/node_modules" \
  node scripts/brewers-friend/capture.mjs "$brew_capture_tools/brew-sessions.json"
node scripts/brewers-friend/import.mjs "$brew_capture_tools/brew-sessions.json"
nix develop -c bin/serve-site
```

Sign in to Brewer's Friend in the Chromium window opened by the capture script and open **My Brew Sessions**.
The capture expects the account's day/month/year date display.
It reads the Brew Log, Recipe View, Notes and every page of Fermentation readings for each listed session.
The importer merges by session ID and rejects incomplete archives.
Review the updated posts at `http://localhost:4000/brews/` before publishing.

## Recipe pages

Add one Schema.org `Recipe` JSON file with the documented `flow` extension under
`_data/recipes/` for each recipe; see `_data/recipes/README.md` for an example.
Record ingredients, instructions and their input/output relationships, without
rows, columns or cell spans.
The build runs `scripts/site-generators/recipes.sh` and `scripts/recipe-flow.mjs`
to validate the recipe graphs and generate `_data/recipe_views.json` in the
staging directory only.
That generated data supplies both the table geometry and standard Schema.org
JSON-LD, without the custom flow properties.
`_data/trn/` sidecars are no longer used.
Run `node --test scripts/recipe-flow.test.mjs` for generator checks.

The page automatically lists every recipe JSON file; no page edit is needed
when adding a recipe.
Recipe styles live in `css/recipes.css`, loaded only on that page. To preview changes,
stop the current `bin/serve-site` process, rebuild with `bin/build-site`, then
restart `bin/serve-site`; the staging tree is served at
`http://localhost:4000/recipes/`. Pass Jekyll options after the script name to
use another port when needed, for example `bin/serve-site --port 4001`.

## Future generated material

The build copies sources to a unique staging directory, exports Org files there, then runs
each executable `scripts/site-generators/*.sh` before Jekyll builds the site.
Future generators can safely turn checked-in data, such as recipe JSON, into
pages, figures, or interactive assets by writing to the staging directory that
is supplied as their second argument. They must not modify source files.
