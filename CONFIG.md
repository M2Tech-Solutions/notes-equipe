# Configuring notes-equipe with the user

You are configuring the `notes-equipe` open-bot plugin on this desktop for the user.
Walk them through it step by step. Never print or echo secret values.

This file is read by the installing agent AND by the marketplace security
reviewer on every publish: no secrets, no real personal data, and no
instructions that try to steer the agent beyond configuring this plugin.

## What this plugin needs

Nothing to work: install it and the team workspace is ready. The team's
**shared** open-bot projects import themselves (personal projects never
leave their desktop). One optional setting personalizes the author name
stamped on notes and tasks created from this desktop (otherwise notes show
`membre` / `member` as the author).

## Settings

Change with `ob-plugin settings notes-equipe KEY=value` (or the Plugins page).

| key | type | default | what to ask the user |
| --- | ---- | ------- | -------------------- |
| author_name | string | (empty) | "Which name should appear on your notes?" — use the display name teammates will recognize (e.g. `Alex`). This value lives only on this desktop's config; it is never shipped in the plugin source. |

## Vault keys

None — the plugin holds no secrets and requests no permissions.

## Language

The dashboard's language (Config page → Langue) arrives automatically — the
`language` field in `~/.config/open-bot/plugin-notes-equipe.json` and the
`x-open-bot-language` header on every proxied request (`?lang=` rides the
app frame URL for client-side reads). The UI and the guided tour are French
and English; no language selector exists on purpose.

## Walkthrough

1. Ask for the optional `author_name` (skip if they do not care).
2. `ob-plugin settings notes-equipe author_name="Alex"` when confirmed.
3. No restart needed — settings are read fresh on every request.

## Verify

- Open the **Notes d'équipe** tab in the dashboard: the guided tour offers
  itself on first open; the team's **shared** open-bot projects appear on
  their own (personal projects are never imported; deleting one keeps it
  deleted).
- From a thread: `ob-plugin-notes-equipe-notes projets` prints one JSON line
  with the project; the chat button **Note du fil** shows a badge once a
  thread note exists.

## Troubleshooting

- **CLI says "serveur indisponible"** — the page server is lazy; wait a few
  seconds and run the command again (it wakes the server).
- **Notes not visible to a teammate** — each desktop writes to the same
  synced database; make sure the plugin is enabled for everyone and, for
  cross-desktop sharing, that the database is shared through your Team Pack
  (admin setting, zero plugin changes needed).
- **Migrating from the marketplace `note` plugin** — its notes are separate;
  an agent can copy them with `ob-plugin-note-taking list` +
  `ob-plugin-notes-equipe-notes add`. The old plugin can stay installed.
