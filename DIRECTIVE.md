# DIRECTIVE — notes-equipe (« Notes d'équipe »)

Build and review specification. Zero secrets, zero real personal information — placeholders only.

## 1. Goal & User Story

A team workspace plugin for open-bot: **shared notes and per-project TODO lists in one app**, linked to the open-bot folders (dashboard Projects) they belong to.

- As a team member, I open the **Notes d'équipe** dashboard tab and see my projects; each project holds its shared notes and its TODO board (status / assignee / due date).
- As a team member in a conversation, I click the **« Note du fil »** chat button to keep a note attached to that thread (badge shows the count).
- As an agent, I call the installed CLIs (`ob-plugin-notes-equipe-notes`, `ob-plugin-notes-equipe-todos`) to list/add/update notes and TODOs per project — including resolving a project by its open-bot folder path — without opening the dashboard.
- Data lives in the plugin's **synced `dashboard.database`**, so every teammate's dashboard shows the same notes and tasks.

## 2. Clarified Decisions & Scope

Decisions confirmed with the user:

1. **All-in-one app** — one plugin/app covers general notes, per-project notes, thread notes, and TODO lists (it is the team's complete notes workspace).
2. **Full tasks** — TODO items carry status (`todo` / `doing` / `done`), optional assignee and optional due date (YYYY-MM-DD).
3. **Marketplace** — the plugin is built to be published publicly (clean source, bilingual UI, guided tour).
4. **Storage** — all notes, projects and TODOs live in the plugin's declared `dashboard.database` (synced SQLite). Cross-desktop team sharing is provided by the open-bot control plane; an admin can additionally share this database through Team Packs with zero manifest changes.
5. **Shared vs local (added mid-build)** — imported team projects carry a `shared` flag (refreshed on re-import by folder match, in both directions); the Projects view groups them into two collapsible native `<details>` sections (« Partagés » / « Locaux »), and the CLI `projets` verb supports `--partagees` / `--locales` filters.
6. **No manual path typing (added mid-build)** — the team's dashboard (open-bot) projects are listed and can be imported without typing: the project form offers a picker fed by `ob-project list`, one button/CLI verb imports them without duplicates (matched by folder/name), and folder paths are filled by selection, never typed.
7. **Automatic import, shared only (added 2026-12-20, user requests)** — the **team-shared** open-bot dashboard projects (`shared-*`) import themselves: every project listing first runs a throttled sync (at most once per 30 s; the `ob-project list` subprocess is async, cached, and capped at 5 s), so shared projects appear with no click. **Personal dashboard projects never auto-import and never leave their desktop** — they must not show up in teammates' dashboards; a workspace project whose dashboard counterpart lost its shared status is downgraded to local (flag refreshed in both directions). Deleting a project records a **dismissal** (folder path, or `name:` prefix when there is no folder) in a `dismissed` table, and neither the automatic sync nor a manual re-import ever re-imports a dismissed project; re-creating or re-linking a project with the same folder/name clears the dismissal. `projet-import` and the UI import button stay as manual force-resyncs and report skipped (dismissed) and ignored (personal) counts.

Out of scope (v1, explicit non-goals):

- Tags on notes (the pre-existing marketplace `note` plugin has them; migration keeps title/body/pin only).
- Checklists inside a note body, file attachments, reminders/notifications.
- Public endpoints, mentions, webhooks, message middleware, personas.
- Automatic import of the existing `note` plugin's data inside plugin code — migration is a one-time agent-run step at install time using the CLIs.

## 3. Chosen Shape & Surfaces

Shape: **app page + tools + chat action + synced database** (mixed composition of the cheapest rungs; a page is required because users act — create/edit notes, projects, tasks — and expect live updates; tools are required because agents must read/write the workspace from any thread).

Surfaces:

- `dashboard.pages`: entry `server.ts` (files[] name), ui `server/index.html`. Lazy server (no `alwaysOn`: writes are rare and a cold start under 30 s is fine; tools wake it).
- `dashboard.tabs[]`: one `kind: "app"` tab, id `notes-equipe`, icon `forum`.
- `dashboard.actions[]`: one thread action `note-fil` (« Note du fil »), `badge: true`, width 0.45.
- `dashboard.database`: 4 tables — `projects`, `notes`, `todos`, `dismissed` (tombstones keeping deleted dashboard projects deleted; schema in manifest; indexes on foreign-ish columns and status).
- `dashboard.tours[]`: one bilingual guided tour `decouverte`, `source: tour.json`, `trigger: "first-open"`.
- `files[]`: server.ts, index.html, app.ts, styles.css, tour.json (exec false), tools/notes.ts, tools/todos.ts (exec true; install as `ob-plugin-notes-equipe-notes` / `ob-plugin-notes-equipe-todos`).
- `skills[]`: one skill `notes-equipe` — lean procedure telling agents when and how to use the two CLIs.
- `configs[]`: `author_name` (string, default `""`) — name stamped as `author` on writes made from this desktop; empty falls back to `membre` (localized in UI, server stores the raw value).
- No vault keys, no permissions, no cron, no hooks, no MCP.

## 4. Architecture, Navigation Map & File Plan

Files (repo `~/plugins-create/notes-equipe/`):

- `open-bot.plugin.json` — manifest (tables + surfaces above).
- `DIRECTIVE.md` — this file (not in `files[]`).
- `server/server.ts` — `@open-bot/plugin-server` app (`definePluginServer` + `servePlugin`, `compatibility.minApiVersion: "1.1.0"`, hermetic `selfTest(t)` with `t.mockDb`). Single writer: **all** writes (UI, tools) go through server routes so `author`/timestamps are stamped server-side from this desktop's config.
- `server/index.html` / `server/app.ts` / `server/styles.css` — frontend (hash-routed views, WebSocket live updates, dashboard theme + language).
- `tour.json` — bilingual guided tour (placeholders only).
- `tools/notes.ts`, `tools/todos.ts` — agent CLIs. Each is self-contained: resolves `ob-plugin page notes-equipe` (wake) + `ob-plugin owner-token notes-equipe` (header+token, **never printed**), waits bounded for readiness (credential loop, then `/healthz` probes), then calls server routes (ids URL-encoded) and prints exactly one compact JSON line. Extra ergonomics beyond the verb plan: `--fichier <file>` / stdin (`-`) note bodies, and `--limite N` with a `truncated: true` flag (clamped to the server limits client-side).
- `smoke.test.ts`, `test/*.test.ts` — tests (not in `files[]`).
- Repo-root `tsconfig.json` stays out of `files[]`.

Routes (all default `auth: "owner"`; bare paths — the dashboard strips `/api/pages/<id>/`):

- `GET /api/me` → `{ author }` (fresh `config.read()`).
- `GET /api/openbot-projects` → the dashboard (open-bot) project list, parsed from a bounded async `ob-project list` subprocess (fixed argv, output treated as data, graceful empty list when unavailable) through the same injectable fetcher as the sync; shared team projects (`shared-*` ids) sort first.
- `GET /api/projects` → throttled auto-sync of dashboard projects first, then the list with `noteCount` + `openTodos`; `?archived=1` includes archived.
- `POST /api/projects` `{name, folder?}` → 201 and clears a matching dismissal. `PATCH /api/projects/:id` `{name?, folder?, archived?}` (folder/name changes clear a matching dismissal). `DELETE /api/projects/:id` → 409 `not_empty` with counts unless `?force=1` (then tx-deletes children and records the dismissal in the same transaction).
- `POST /api/projects/import` → manual force re-sync through the same sync function (imports shared projects only, respects dismissals, refreshes the `shared` flag both ways, never duplicates); returns `{created, flagged, skipped, total, ignoredPersonal}`.
- `GET /api/notes` `?project=<id>&thread=<id>&scope=general|thread&q=<text>&pinned=1&limit=` → rows (pinned first, `updated_at` desc, default limit 100).
- `POST /api/notes` `{title, body, projectId?, threadId?}` → 201 (validates project exists, at least title or body).
- `PATCH /api/notes/:id` `{title?, body?, pinned?, projectId?}` → stamps `updated_at`, broadcasts.
- `DELETE /api/notes/:id` → `{ok}`.
- `GET /api/todos` `?project=<id>&status=todo|doing|done` → rows (`created_at` asc).
- `POST /api/todos` `{title, projectId?, assignee?, due?, status?}`; `PATCH /api/todos/:id` `{title?, status?, assignee?, due?, projectId?}`; `DELETE /api/todos/:id`.
- `actionBadges: { "note-fil": count notes WHERE thread_id = ctx.thread?.id }` (0 → hidden).
- `ws /api/ws` — on connect sends `{type:"ready"}`; every write broadcasts `{type:"changed", tables:[...]}`; clients refetch the current view (debounced 300 ms).

Data storage: declared `dashboard.database` tables only; ids are server-generated `crypto.randomUUID()`; timestamps `Date.now()` integers; `due` is `""` or `YYYY-MM-DD` string; `pinned`/`archived` are 0/1 integers.

Navigation map (hash routing only, relative paths only — never root-absolute):

- `#/projets` (default) — project cards in two collapsible groups (« Partagés » / « Locaux », native `<details>`/`<summary>`, open by default) + « Nouveau projet » inline form (with an open-bot project picker that fills name + folder + shared flag) + « Importer les projets open-bot » button + archived toggle.
- `#/projet/<id>` — project detail: header (name, folder), notes section, TODO board (À faire / En cours / Fait columns), back link to `#/projets`.
- `#/notes` — all notes with search, scope filters (Toutes / Générales / Du fil / par projet), pinned section, create/edit inline editor. When a thread context exists, a « Notes de ce fil » chip filter is offered.
- `#/taches` — all TODOs with project filter and status groups; add form.
- Help button (all views) calls `window.openbot?.tours?.offer("decouverte")` (feature-checked).

## 5. User Experience, Responsiveness & States

- Friendly copy, French-first with English mirror (`t(fr,en)` helper). Language from `?lang=` → `openbot.system.info().language` → navigator fallback. No language selector.
- Theme: scaffold variables (`prefers-color-scheme` fallback + `:root[data-ob-theme]` live tokens). `system-ui` only, one accent.
- Layout: max-width column, flex-wrap grids, `min-width: 0`; TODO board columns collapse to stacked groups under 640 px; nav tabs wrap; zero horizontal overflow at desktop, ~400 px split-pane, and 390×844 mobile.
- States: loading skeletons (muted text), empty states with a one-line hint per view, error banner with a manual **Réessayer** button (never auto-retry, never `location.reload()`), missing-config is not an error (author falls back), WebSocket reconnect with exponential backoff + jitter paused when the pane is hidden. `window.confirm`/`prompt`/`alert` are never used — deletes use inline two-step confirm buttons; editing is inline forms.
- Request-loop safeguards: every fetch checks `res.ok` before `res.json()`; WS `onmessage` triggers at most one debounced refetch per tick; no writes inside `onContext`/`onChange` listeners; all fetch/WebSocket paths relative (`api/...`, `new URL("api/ws", document.baseURI)`).

## 6. Guided Tour Plan (required for the `kind: "app"` tab)

- `tour.json` in `files[]` (`exec: false`), declared as `dashboard.tours[{id: "decouverte", title: "English · Français", source: "tour.json", trigger: "first-open"}]`; tour `version: 1`.
- Bilingual `{en, fr}` for the tour title and every step title/description. All steps target the **always-present static header controls** (one `data-ob-tour` each, unique on the page, rendered in `index.html` regardless of view or data): `brand`, `nav-projets`, `nav-notes`, `nav-taches`, `btn-help`. Dynamic in-view controls (forms, cards) intentionally carry no tour target so every target always exists in the rendered DOM, even on a fresh empty install.
- Steps (one clear action each, default advance): welcome → projects overview (click **Projets**: group work per project, linked to open-bot folders) → notes (click **Notes**: general, per-project and thread notes, search, pin) → tasks (click **Tâches**: TODO board with status/assignee/due) → help (click **?** anytime to replay this tour).
- No `.simulate()` demos in v1 (empty states carry the explanation) — no fake data, no services contacted. All steps are read-only navigations.
- Replay: `btn-help` calls `window.openbot?.tours?.offer("decouverte")` with a feature check.

## 7. Verification & Live Landing Plan

- `smoke.test.ts`: scaffold checks + `verifyPluginServer(app)`.
- `test/helpers.test.ts`: pure validation helpers (note/task input validation, due-date pattern, scope filters).
- `test/tour.test.ts`: tour.json contract — `id`, `version >= 1`, bilingual `{en, fr}` titles/descriptions on every step, `page: "app:notes-equipe"`, unique step ids, every `target` appears as a `data-ob-tour` attribute in `server/index.html` or `server/app.ts`; manifest declares the tour source + `trigger: "first-open"`; every `dashboard.database` table has a primary key (read from the manifest).
- Hermetic route checks in `selfTest(t)` with `t.mockDb`: auth (401/403), notes list scoped by thread (asserting the thread filter reaches the query), POST validation errors (400), POST 201 insert, unknown note id → 404, project delete guarded (`409 not_empty`) then `?force=1` success (and its dismissal insert), project counts, badge count, auto-sync on project listing (stubbed async dashboard fetcher — no subprocess: unknown shared projects inserted, dismissed folders skipped, personal projects never inserted, recreate clears the dismissal).
- After council approval: `ob-plugin council check`, sandboxed `tsc --noEmit` + `bun test`, `ob-plugin compat-test`, `ob-plugin test`, `ob-plugin validate`, `ob-plugin doctor`, then `ob-plugin dev` under `ob-process` and the four live browser gates (clean landing + settle with zero request loops; full navigation + `controlUrl` negative auth checks; desktop/split-pane/mobile zero-overflow with inspected light/dark captures; tour DOM targets present).
- Installed checks: `ob-plugin install --path`, then CLI round-trip (`ob-plugin-notes-equipe-notes projets/add/list`, todos add/set/list) against the live server with the owner token (never printed), plus badge and thread-scope verification.
- Stress test cases: create project linked to a folder → add notes from CLI + UI concurrently → cycle tasks to done → thread note via chat action → delete guarded → uninstall/reinstall keeps DB while enabled, search finds CRLF/accents text.

## 8. Privacy & Safety Constraints

- Minimum permissions: none (no vault, no middleware). Owner-token auth stays the default on every route; no `auth: "none"`, no public routes.
- Zero secrets / zero real personal information in any shipped file (placeholders `Alex`, `Acme Corp`, `example.com`); author names come from per-desktop settings at runtime.
- CLI tools never print the owner token; they read it via `ob-plugin owner-token` inside the process.
- Test isolation: unit tests use in-memory stubs; live server tests use throwaway temp data dirs/ports.
- No subprocesses, no network calls, no filesystem reads in `selfTest`.
