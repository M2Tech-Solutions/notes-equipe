# Notes d'équipe (notes-equipe)

One shared workspace for your open-bot team: **notes and TODO lists organized per project**, linked to the open-bot folders they belong to.

- **Projects** — one card per team project, optionally linked to its open-bot folder path, with note and open-task counts. **Shared** open-bot dashboard projects import automatically; personal projects stay on the desktop that owns them, and a project you delete stays deleted.
- **Notes** — general team notes, per-project notes, and notes attached to a conversation thread; search, pins, full editing.
- **Tasks** — a per-project TODO board (To do / Doing / Done) with optional assignee and due date.
- **« Note du fil »** — a chat button (with a badge) that keeps a note on the current conversation.
- **Agent CLIs** — `ob-plugin-notes-equipe-notes` and `ob-plugin-notes-equipe-todos` let any agent list, add, edit and search notes and tasks from any thread, including finding a project by its folder.
- **Bilingual** — French/English interface and first-open guided tour (replayable from the **?** button).
- **Synced storage** — data lives in the plugin's own synced SQLite database (`dashboard.database`), so every teammate's dashboard shows the same workspace; it can also be shared through Team Packs.

Zero configuration required — optionally set your name (Plugins → Settings → `author_name`) to stamp it on notes you create.

## For agents

Load the bundled `notes-equipe` skill for the CLI verbs (both tools print one JSON line and support `--help`).
