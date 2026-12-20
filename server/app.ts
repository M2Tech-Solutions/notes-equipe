// Browser code for Notes d'équipe — hash-routed views, relative fetches only
// ("api/...", never "/api/..."), WebSocket live updates with bounded backoff,
// dashboard theme via CSS variables, dashboard language (no selector).
// All user data is rendered with textContent — never innerHTML.

type ProjectRow = {
  id: string
  name: string
  folder: string
  shared: number
  archived: number
  created_at: number
  noteCount?: number
  openTodos?: number
}
type NoteRow = {
  id: string
  project_id: string
  thread_id: string
  title: string
  body: string
  author: string
  pinned: number
  created_at: number
  updated_at: number
}
type TodoRow = {
  id: string
  project_id: string
  title: string
  status: string
  assignee: string
  due: string
  created_at: number
  updated_at: number
}

type ExternalProject = { id: string; name: string; folder: string; shared: boolean }

type OpenBot = {
  system?: { info?: () => Promise<{ language?: string }> }
  context?: { thread?: { id?: string } | null }
  tours?: { offer?: (id: string) => void }
}
declare global {
  interface Window {
    openbot?: OpenBot
  }
}

// ── i18n (dashboard language, no selector) ─────────────────────────────────
type Lang = "fr" | "en"
const DICT = {
  fr: {
    appName: "Notes d'équipe",
    projets: "Projets",
    notes: "Notes",
    taches: "Tâches",
    nouveauProjet: "Nouveau projet",
    projetsOpenbot: "Projets open-bot",
    importer: "Importer les projets partagés",
    lienOpenbot: "Lier à un projet open-bot (remplit le nom et le dossier)",
    partage: "partagé",
    partages: "Partagés",
    locaux: "Locaux",
    importFait: "importé(s)",
    importSkip: "déjà supprimé(s)",
    importIgnore: "personnel(s) ignoré(s)",
    importErreur: "Import impossible — réessayez",
    membre: "membre",
    nomProjet: "Nom du projet",
    dossier: "Dossier open-bot (optionnel)",
    dossierHint: "ex. /home/agent/workspace/mon-projet",
    ouvrir: "Ouvrir",
    modifier: "Modifier",
    archiver: "Archiver",
    restaurer: "Restaurer",
    supprimer: "Supprimer",
    confirmer: "Confirmer ?",
    annuler: "Annuler",
    enregistrer: "Enregistrer",
    voirArchives: "Voir les archivés",
    aucunProjet: "Aucun projet — créez le premier pour l'équipe.",
    nouvelleNote: "Nouvelle note",
    titre: "Titre",
    contenu: "Contenu",
    epinglee: "Épinglée",
    epingler: "Épingler",
    depingler: "Dépingler",
    chercher: "Chercher dans les notes…",
    toutes: "Toutes",
    generales: "Générales",
    duFil: "Du fil",
    parProjet: "Par projet",
    aucuneNote: "Aucune note — partagez la première.",
    notesFil: "Notes de ce fil",
    ajouterTache: "Ajouter la tâche",
    nouvelleTache: "Nouvelle tâche",
    responsable: "Responsable",
    echeance: "Échéance",
    statut: "Statut",
    aFaire: "À faire",
    enCours: "En cours",
    fait: "Fait",
    aucuneTache: "Aucune tâche — ajoutez la première.",
    restantes: "ouvertes",
    supprimera: "Supprimer aussi le contenu du projet",
    contient: "Ce projet contient",
    noteS: "note(s)",
    tacheS: "tâche(s)",
    reessayer: "Réessayer",
    erreur: "Erreur",
    enDirect: "en direct",
    horsLigne: "hors ligne",
    vous: "Vous :",
    retour: "← Projets",
    tacheFaitePour: "pour",
    introuvable: "Projet introuvable.",
    chargement: "Chargement…",
    recherche: "Recherche",
  },
  en: {
    appName: "Team notes",
    projets: "Projects",
    notes: "Notes",
    taches: "Tasks",
    nouveauProjet: "New project",
    projetsOpenbot: "open-bot projects",
    importer: "Import shared open-bot projects",
    lienOpenbot: "Link an open-bot project (fills name and folder)",
    partage: "shared",
    partages: "Shared",
    locaux: "Local",
    importFait: "imported",
    importSkip: "already deleted",
    importIgnore: "personal skipped",
    importErreur: "Import failed — try again",
    membre: "member",
    nomProjet: "Project name",
    dossier: "open-bot folder (optional)",
    dossierHint: "e.g. /home/agent/workspace/my-project",
    ouvrir: "Open",
    modifier: "Edit",
    archiver: "Archive",
    restaurer: "Restore",
    supprimer: "Delete",
    confirmer: "Confirm?",
    annuler: "Cancel",
    enregistrer: "Save",
    voirArchives: "Show archived",
    aucunProjet: "No project yet — create the first one for the team.",
    nouvelleNote: "New note",
    titre: "Title",
    contenu: "Body",
    epinglee: "Pinned",
    epingler: "Pin",
    depingler: "Unpin",
    chercher: "Search notes…",
    toutes: "All",
    generales: "General",
    duFil: "This thread",
    parProjet: "By project",
    aucuneNote: "No notes yet — share the first one.",
    notesFil: "Thread notes",
    ajouterTache: "Add task",
    nouvelleTache: "New task",
    responsable: "Assignee",
    echeance: "Due date",
    statut: "Status",
    aFaire: "To do",
    enCours: "Doing",
    fait: "Done",
    aucuneTache: "No tasks yet — add the first one.",
    restantes: "open",
    supprimera: "Also delete the project content",
    contient: "This project contains",
    noteS: "note(s)",
    tacheS: "task(s)",
    reessayer: "Retry",
    erreur: "Error",
    enDirect: "live",
    horsLigne: "offline",
    vous: "You:",
    retour: "← Projects",
    tacheFaitePour: "for",
    introuvable: "Project not found.",
    chargement: "Loading…",
    recherche: "Search",
  },
} as const
type Key = keyof typeof DICT.fr
let lang: Lang = "fr"
const t = (k: Key): string => DICT[lang][k] ?? DICT.fr[k]

// ── Tiny DOM helper (textContent only) ─────────────────────────────────────
type Attrs = Partial<{
  class: string
  type: string
  value: string
  placeholder: string
  href: string
  title: string
  id: string
  for: string
  checked: boolean
  disabled: boolean
  open: boolean
  onclick: () => void
  ariaLabel: string
}>
function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Attrs = {},
  ...children: (Node | string | null | undefined)[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag)
  for (const [k, v] of Object.entries(attrs) as [keyof Attrs, unknown][]) {
    if (k === "value") {
      // Assign as a property: an empty option value must stay "" (not fall
      // back to the option text like a missing attribute would).
      (node as HTMLInputElement).value = v === undefined || v === null ? "" : String(v)
      continue
    }
    if (v === undefined || v === null || v === "") continue
    switch (k) {
      case "class":
        node.className = v as string
        break
      case "checked":
        (node as HTMLInputElement).checked = Boolean(v)
        break
      case "open":
        (node as HTMLDetailsElement).open = Boolean(v)
        break
      case "disabled":
        (node as HTMLInputElement).disabled = Boolean(v)
        break
      case "for":
        (node as HTMLLabelElement).htmlFor = v as string
        break
      case "onclick":
        node.addEventListener("click", v as () => void)
        break
      case "ariaLabel":
        node.setAttribute("aria-label", v as string)
        break
      default:
        node.setAttribute(k, String(v))
    }
  }
  for (const child of children) {
    if (child === null || child === undefined) continue
    node.append(child instanceof Node ? child : document.createTextNode(child))
  }
  return node
}

// ── State ──────────────────────────────────────────────────────────────────
const view = document.getElementById("view") as HTMLElement
const conn = document.getElementById("conn") as HTMLElement
const meEl = document.getElementById("me") as HTMLElement
let threadId = ""
let author = ""
let projects: ProjectRow[] = []
let showArchived = false
let editorOpen = false
let pendingRefresh = false
let refreshTimer: ReturnType<typeof setTimeout> | null = null
let requestSeq = 0

// ── API (relative paths only, res.ok checked) ──────────────────────────────
class ApiError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}
async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`api${path}`, {
    ...init,
    headers: { "content-type": "application/json", ...(init?.headers ?? {}) },
  })
  const text = await res.text()
  let body: unknown = null
  try {
    body = text ? JSON.parse(text) : null
  } catch {
    body = null
  }
  if (!res.ok) {
    const message =
      body && typeof body === "object" && "error" in body && typeof (body as { error: unknown }).error === "string"
        ? (body as { error: string }).error
        : `HTTP ${res.status}`
    throw new ApiError(res.status, message)
  }
  return body as T
}

// ── WebSocket (bounded backoff + jitter, paused when hidden) ───────────────
let socket: WebSocket | null = null
let retryTimer: ReturnType<typeof setTimeout> | null = null
let retryDelay = 1000
let wsActive = true

function disconnectWs() {
  if (retryTimer) {
    clearTimeout(retryTimer)
    retryTimer = null
  }
  if (socket) {
    const current = socket
    socket = null
    current.close()
  }
}

function userTyping(): boolean {
  const active = document.activeElement
  return (
    active !== null &&
    view.contains(active) &&
    (active.tagName === "INPUT" || active.tagName === "TEXTAREA" || active.tagName === "SELECT")
  )
}

function scheduleRefresh() {
  // Never wipe content while an editor is open or the user is typing:
  // defer, and flush as soon as the field is left or the editor closes.
  if (editorOpen || userTyping()) {
    pendingRefresh = true
    return
  }
  if (refreshTimer) clearTimeout(refreshTimer)
  refreshTimer = setTimeout(() => {
    refreshTimer = null
    void route()
  }, 300)
}

// Flush a deferred refresh when the user leaves the field they were typing in.
view.addEventListener(
  "focusout",
  () => {
    setTimeout(() => {
      if (pendingRefresh && !editorOpen && !userTyping()) {
        pendingRefresh = false
        scheduleRefresh()
      }
    }, 80)
  },
)

function connectWs() {
  if (!wsActive || socket) return
  if (retryTimer) {
    clearTimeout(retryTimer)
    retryTimer = null
  }
  const wsUrl = new URL("api/ws", document.baseURI)
  wsUrl.protocol = wsUrl.protocol === "https:" ? "wss:" : "ws:"
  const next = new WebSocket(wsUrl)
  socket = next
  next.addEventListener("open", () => {
    retryDelay = 1000
    conn.textContent = t("enDirect")
    conn.className = "conn live"
  })
  next.addEventListener("message", (event) => {
    try {
      const msg = JSON.parse(String(event.data)) as { type?: string }
      if (msg.type === "changed") scheduleRefresh()
    } catch {
      // ignore malformed frames
    }
  })
  next.addEventListener("close", () => {
    if (socket === next) socket = null
    conn.textContent = t("horsLigne")
    conn.className = "conn off"
    if (!wsActive) return
    const wait = Math.round(retryDelay * (0.8 + Math.random() * 0.4))
    retryDelay = Math.min(retryDelay * 2, 15_000)
    retryTimer = setTimeout(() => {
      retryTimer = null
      connectWs()
    }, wait)
  })
}

document.addEventListener("visibilitychange", () => {
  wsActive = document.visibilityState !== "hidden"
  if (wsActive) connectWs()
  else disconnectWs()
})
window.addEventListener("pagehide", () => {
  wsActive = false
  disconnectWs()
})

// ── Shared UI pieces ───────────────────────────────────────────────────────
function fmtDate(ts: number): string {
  return new Date(ts).toLocaleDateString(lang === "fr" ? "fr-CA" : "en-CA")
}

function errorBox(message: string): HTMLElement {
  const retry = el("button", { class: "btn", type: "button", onclick: () => void route() }, t("reessayer"))
  return el("div", { class: "error-box" }, el("strong", {}, `${t("erreur")} : `), message, " ", retry)
}

function loadingBox(): HTMLElement {
  return el("p", { class: "muted" }, t("chargement"))
}

function armDelete(btn: HTMLButtonElement, onConfirm: () => void) {
  btn.addEventListener("click", () => {
    if (btn.dataset.armed === "1") {
      btn.dataset.armed = ""
      onConfirm()
      return
    }
    btn.dataset.armed = "1"
    btn.textContent = t("confirmer")
    btn.classList.add("armed")
    setTimeout(() => {
      if (btn.isConnected && btn.dataset.armed === "1") {
        btn.dataset.armed = ""
        btn.textContent = t("supprimer")
        btn.classList.remove("armed")
      }
    }, 3000)
  })
}

function projectName(id: string): string {
  return projects.find((p) => p.id === id)?.name ?? ""
}

function openEditor() {
  editorOpen = true
  // A pending debounced refresh must not fire and discard this editor.
  if (refreshTimer) {
    clearTimeout(refreshTimer)
    refreshTimer = null
  }
}
function closeEditor() {
  editorOpen = false
  if (pendingRefresh) {
    pendingRefresh = false
    scheduleRefresh()
  }
}

// ── Notes editor + card ────────────────────────────────────────────────────
function noteEditor(existing: NoteRow | null, presetProject: string, presetThread: string, onDone: () => void): HTMLElement {
  openEditor()
  const title = el("input", { class: "input", type: "text", value: existing?.title ?? "", placeholder: t("titre"), ariaLabel: t("titre") })
  const body = el("textarea", { class: "input area", placeholder: t("contenu"), ariaLabel: t("contenu") })
  body.value = existing?.body ?? ""
  const projectSelect = projectSelectEl(existing?.project_id ?? presetProject, true, existing?.project_id ?? "")
  const err = el("p", { class: "field-error" })
  const save = el("button", { class: "btn primary", type: "submit" }, t("enregistrer"))
  const cancel = el(
    "button",
    { class: "btn ghost", type: "button", onclick: () => { closeEditor(); onDone() } },
    t("annuler"),
  )
  const form = el("form", { class: "card editor" }, title, projectSelect, body, err, el("div", { class: "row" }, save, cancel))
  form.addEventListener("submit", (e) => {
    e.preventDefault()
    const payload = { title: title.value.trim(), body: body.value, projectId: (projectSelect as HTMLSelectElement).value }
    if (!payload.title && !payload.body.trim()) {
      err.textContent = `${t("titre")} / ${t("contenu")}`
      return
    }
    save.disabled = true
    const call = existing
      ? api<{ ok: true }>(`/notes/${existing.id}`, { method: "PATCH", body: JSON.stringify(payload) })
      : api<{ id: string }>("/notes", { method: "POST", body: JSON.stringify({ ...payload, threadId: presetThread }) })
    call
      .then(() => {
        closeEditor()
        onDone()
      })
      .catch((ex: Error) => {
        save.disabled = false
        err.textContent = ex.message
      })
  })
  return form
}

function noteCard(note: NoteRow, onDone: () => void): HTMLElement {
  const meta = el(
    "p",
    { class: "meta" },
    note.author || t("membre"),
    " · ",
    fmtDate(note.updated_at),
    note.project_id && projectName(note.project_id) ? el("span", { class: "chip" }, projectName(note.project_id)) : null,
    note.thread_id ? el("span", { class: "chip thread" }, t("notesFil")) : null,
  )
  const titleEl = el("h3", { class: "card-title" }, note.title || t("notes"))
  const bodyEl = el("p", { class: "note-body" }, note.body)
  const pin = el(
    "button",
    {
      class: "btn ghost small",
      type: "button",
      title: note.pinned ? t("depingler") : t("epingler"),
      ariaLabel: note.pinned ? t("depingler") : t("epingler"),
      onclick: () => {
        pin.disabled = true
        api(`/notes/${note.id}`, { method: "PATCH", body: JSON.stringify({ pinned: note.pinned ? 0 : 1 }) })
          .then(onDone)
          .catch(() => (pin.disabled = false))
      },
    },
    note.pinned ? "★" : "☆",
  )
  const edit = el(
    "button",
    {
      class: "btn ghost small",
      type: "button",
      onclick: () => card.replaceWith(noteEditor(note, "", note.thread_id, onDone)),
    },
    t("modifier"),
  )
  const del = el("button", { class: "btn ghost small danger", type: "button" }, t("supprimer"))
  armDelete(del, () => {
    api(`/notes/${note.id}`, { method: "DELETE" })
      .then(onDone)
      .catch(() => (del.textContent = t("supprimer")))
  })
  const card: HTMLElement = el(
    "article",
    { class: `card note${note.pinned ? " pinned" : ""}` },
    el("div", { class: "row spread" }, titleEl, el("div", { class: "row" }, pin, edit, del)),
    meta,
    note.body ? bodyEl : null,
  )
  return card
}

// ── Projects ───────────────────────────────────────────────────────────────
function projectSelectEl(selected: string, withGeneral: boolean, includeArchivedId = ""): HTMLElement {
  const select = el("select", { class: "input", ariaLabel: t("parProjet") })
  if (withGeneral) select.append(el("option", { value: "" }, t("generales")))
  // includeArchivedId keeps a hidden (archived) project selectable so editing
  // its notes never silently detaches them to general.
  for (const p of projects.filter((p) => !p.archived || p.id === includeArchivedId)) {
    const opt = el("option", { value: p.id }, p.name)
    if (p.id === selected) opt.selected = true
    select.append(opt)
  }
  return select
}

function projectForm(existing: ProjectRow | null, external: ExternalProject[], onDone: () => void): HTMLElement {
  let pickedShared = 0
  openEditor()
  const name = el("input", { class: "input", type: "text", value: existing?.name ?? "", placeholder: t("nomProjet"), ariaLabel: t("nomProjet") })
  const folder = el("input", {
    class: "input mono",
    type: "text",
    value: existing?.folder ?? "",
    placeholder: t("dossierHint"),
  })
  const err = el("p", { class: "field-error" })
  const save = el("button", { class: "btn primary", type: "submit" }, t("enregistrer"))
  const cancel = el(
    "button",
    { class: "btn ghost", type: "button", onclick: () => { closeEditor(); onDone() } },
    t("annuler"),
  )
  const form = el(
    "form",
    { class: "card editor" },
    el("label", {}, name),
    el("label", {}, `${t("dossier")} — `, folder),
    err,
    el("div", { class: "row" }, save, cancel),
  )
  if (!existing && external.length) {
    const picker = el("select", { class: "input", ariaLabel: t("projetsOpenbot") })
    picker.append(el("option", { value: "" }, `${t("lienOpenbot")}`))
    for (const ext of external) {
      const opt = el("option", { value: ext.id }, `${ext.name} — ${ext.folder}`)
      picker.append(opt)
    }
    picker.addEventListener("change", () => {
      const chosen = external.find((x) => x.id === (picker as HTMLSelectElement).value)
      if (chosen) {
        name.value = chosen.name
        folder.value = chosen.folder
        pickedShared = chosen.shared ? 1 : 0
      }
    })
    form.prepend(picker)
  }
  form.addEventListener("submit", (e) => {
    e.preventDefault()
    const payload: { name: string; folder: string; shared?: number } = { name: name.value.trim(), folder: folder.value.trim() }
    if (!existing && pickedShared) payload.shared = 1
    if (!payload.name) {
      err.textContent = t("nomProjet")
      return
    }
    save.disabled = true
    const call = existing
      ? api(`/projects/${existing.id}`, { method: "PATCH", body: JSON.stringify(payload) })
      : api("/projects", { method: "POST", body: JSON.stringify(payload) })
    call
      .then(() => {
        closeEditor()
        onDone()
      })
      .catch((ex: Error) => {
        save.disabled = false
        err.textContent = ex.message
      })
  })
  return form
}

function projectCard(p: ProjectRow, onDone: () => void): HTMLElement {
  const counts = el(
    "p",
    { class: "meta" },
    `${p.noteCount ?? 0} ${t("noteS")} · ${p.openTodos ?? 0} ${t("taches")} ${t("restantes")}`,
  )
  const folderEl = p.folder ? el("p", { class: "meta mono" }, p.folder) : null
  const open = el("a", { class: "btn small", href: `#/projet/${p.id}` }, t("ouvrir"))
  const edit = el(
    "button",
    { class: "btn ghost small", type: "button", onclick: () => card.replaceWith(projectForm(p, [], onDone)) },
    t("modifier"),
  )
  const archive = el(
    "button",
    {
      class: "btn ghost small",
      type: "button",
      onclick: () => {
        archive.disabled = true
        api(`/projects/${p.id}`, { method: "PATCH", body: JSON.stringify({ archived: p.archived ? 0 : 1 }) })
          .then(onDone)
          .catch(() => (archive.disabled = false))
      },
    },
    p.archived ? t("restaurer") : t("archiver"),
  )
  const del = el("button", { class: "btn ghost small danger", type: "button" }, t("supprimer"))
  del.addEventListener("click", () => {
    if (del.dataset.armed !== "1") {
      del.dataset.armed = "1"
      del.textContent = t("confirmer")
      del.classList.add("armed")
      setTimeout(() => {
        if (del.isConnected && del.dataset.armed === "1") {
          del.dataset.armed = ""
          del.textContent = t("supprimer")
          del.classList.remove("armed")
        }
      }, 3000)
      return
    }
    api(`/projects/${p.id}`, { method: "DELETE" })
      .then(onDone)
      .catch((ex: ApiError) => {
        del.textContent = t("supprimer")
        del.dataset.armed = ""
        del.classList.remove("armed")
        if (ex.status !== 409) return
        // Guarded delete: surface the server's counts, then offer a force delete.
        const force = el("button", { class: "btn danger small", type: "button" }, `${t("supprimer")} — force`)
        force.addEventListener("click", () => {
          api(`/projects/${p.id}?force=1`, { method: "DELETE" })
            .then(onDone)
            .catch(() => (force.disabled = false))
        })
        panel.replaceChildren(el("p", { class: "meta warn" }, ex.message), force)
      })
  })
  const panel = el("div", { class: "panel" })
  const card: HTMLElement = el(
    "article",
    { class: `card project${p.archived ? " archived" : ""}` },
    el("div", { class: "row spread" }, el("h3", { class: "card-title" }, p.name), archive),
    folderEl,
    counts,
    el("div", { class: "row" }, open, edit, del),
    panel,
  )
  return card
}

async function viewProjets(flash = "") {
  const token = ++requestSeq
  // A re-render (route, filter chip, onDone) discards any open editor state.
  editorOpen = false
  pendingRefresh = false
  view.replaceChildren(loadingBox())
  try {
    const [data, extData] = await Promise.all([
      api<{ projects: ProjectRow[] }>("/projects?archived=1"),
      api<{ projects: ExternalProject[] }>("/openbot-projects").catch(() => ({ projects: [] as ExternalProject[] })),
    ])
    if (token !== requestSeq) return
    projects = data.projects
    const external = extData.projects
    const list = projects.filter((p) => showArchived || !p.archived)
    const runImport = () => {
      const btn = importBtn as HTMLButtonElement | null
      if (!btn) return
      btn.disabled = true
      api<{ created: number; skipped: number; ignoredPersonal: number }>("/projects/import", { method: "POST", body: "{}" })
        .then((r) => {
          // The view is rebuilt after importing, so the counts ride the fresh render.
          const parts = [`${r.created} ${t("importFait")}`]
          if (r.skipped) parts.push(`${r.skipped} ${t("importSkip")}`)
          if (r.ignoredPersonal) parts.push(`${r.ignoredPersonal} ${t("importIgnore")}`)
          void viewProjets(parts.join(" · "))
        })
        .catch(() => {
          void viewProjets(t("importErreur"))
        })
    }
    const importBtn: HTMLElement | null = external.length
      ? el(
          "button",
          { class: "btn", type: "button", onclick: runImport },
          `⤓ ${t("importer")}`,
        )
      : null
    const lastImport = el("span", { class: "muted small" })
    if (flash) lastImport.textContent = flash
    const newBtn = el(
      "button",
      {
        class: "btn primary",
        type: "button",
        onclick: () => {
          newBtn.disabled = true
          formWrap.replaceWith(projectForm(null, external, () => void viewProjets()))
        },
      },
      `＋ ${t("nouveauProjet")}`,
    )
    const formWrap = el("div", {})
    const toggle = el("input", { type: "checkbox", checked: showArchived })
    toggle.addEventListener("change", () => {
      showArchived = toggle.checked
      void viewProjets()
    })
    const head = el(
      "div",
      { class: "row spread wrap" },
      el("div", { class: "row wrap" }, newBtn, importBtn, lastImport),
      el("label", { class: "muted small" }, toggle, ` ${t("voirArchives")}`),
    )
    // Shared team projects and local ones stay in two collapsible groups.
    const group = (title: string, rows: ProjectRow[]): HTMLElement => {
      const details = el("details", { class: "group", open: true })
      details.append(
        el("summary", {}, `${title} (${rows.length})`),
        el("div", { class: "grid" }, ...rows.map((p) => projectCard(p, () => void viewProjets()))),
      )
      return details
    }
    const sharedList = list.filter((p) => p.shared)
    const localList = list.filter((p) => !p.shared)
    const groups: HTMLElement[] = []
    if (sharedList.length) groups.push(group(t("partages"), sharedList))
    if (localList.length) groups.push(group(t("locaux"), localList))
    view.replaceChildren(
      head,
      formWrap,
      ...(groups.length ? groups : [el("p", { class: "muted" }, t("aucunProjet"))]),
    )
  } catch (ex) {
    if (token === requestSeq) view.replaceChildren(errorBox((ex as Error).message))
  }
}

// ── Project detail ─────────────────────────────────────────────────────────
async function viewProjet(id: string) {
  const token = ++requestSeq
  // A re-render (route, filter chip, onDone) discards any open editor state.
  editorOpen = false
  pendingRefresh = false
  view.replaceChildren(loadingBox())
  try {
    // Resolve the project first so an unknown id reaches the localized
    // "not found" state instead of a raw notes-route 404.
    const projData = await api<{ projects: ProjectRow[] }>("/projects?archived=1")
    if (token !== requestSeq) return
    projects = projData.projects
    const project = projects.find((p) => p.id === id)
    if (!project) {
      view.replaceChildren(el("p", { class: "muted" }, t("introuvable")), el("a", { href: "#/projets" }, t("retour")))
      return
    }
    const [noteData, todoData] = await Promise.all([
      api<{ notes: NoteRow[] }>(`/notes?project=${encodeURIComponent(id)}&limit=200`),
      api<{ todos: TodoRow[] }>(`/todos?project=${encodeURIComponent(id)}&limit=500`),
    ])
    if (token !== requestSeq) return
    const newNoteBtn = el(
      "button",
      { class: "btn primary small", type: "button", onclick: () => { newNoteBtn.disabled = true; editorSlot.replaceWith(noteEditor(null, id, "", () => void viewProjet(id))) } },
      `＋ ${t("nouvelleNote")}`,
    )
    const editorSlot = el("div", {})
    const noteList = el(
      "div",
      { class: "stack" },
      ...(noteData.notes.length ? noteData.notes.map((n) => noteCard(n, () => void viewProjet(id))) : [el("p", { class: "muted" }, t("aucuneNote"))]),
    )

    const board = todoBoard(todoData.todos, () => void viewProjet(id))

    const head: (Node | string)[] = [
      el("a", { class: "back", href: "#/projets" }, t("retour")),
      el("h2", {}, project.name),
    ]
    if (project.folder) head.push(el("p", { class: "meta mono" }, project.folder))
    head.push(
      el("h3", {}, t("notes")),
      el("div", { class: "row" }, newNoteBtn),
      editorSlot,
      noteList,
      el("h3", {}, t("taches")),
      taskForm({ fixedProject: id, onDone: () => void viewProjet(id) }),
      board,
    )
    view.replaceChildren(...head)
  } catch (ex) {
    if (token === requestSeq) view.replaceChildren(errorBox((ex as Error).message))
  }
}

// ── Todos shared board + add form ──────────────────────────────────────────
const STATUS_ORDER = ["todo", "doing", "done"] as const
function statusLabel(s: string): string {
  return s === "todo" ? t("aFaire") : s === "doing" ? t("enCours") : t("fait")
}

// Always-present add form (not a transient editor): it must not set the
// editorOpen guard — live refreshes stay allowed while it is merely visible,
// and the userTyping() guard protects unsaved keystrokes instead.
function taskForm(opts: { fixedProject?: string; onDone: () => void }): HTMLElement {
  const title = el("input", { class: "input", type: "text", placeholder: t("nouvelleTache"), ariaLabel: t("nouvelleTache") })
  const assignee = el("input", { class: "input", type: "text", placeholder: t("responsable"), ariaLabel: t("responsable") })
  const due = el("input", { class: "input", type: "date", ariaLabel: t("echeance") })
  const status = el("select", { class: "input", ariaLabel: t("statut") })
  for (const s of STATUS_ORDER) status.append(el("option", { value: s }, statusLabel(s)))
  const project = opts.fixedProject !== undefined ? null : projectSelectEl("", true)
  const err = el("p", { class: "field-error" })
  const add = el("button", { class: "btn primary small", type: "submit" }, t("ajouterTache"))
  const form = el(
    "form",
    { class: "card editor compact" },
    title,
    el("div", { class: "row wrap" }, project, assignee, due, status, err),
    el("div", { class: "row" }, add),
  )
  form.addEventListener("submit", (e) => {
    e.preventDefault()
    if (!title.value.trim()) {
      err.textContent = t("titre")
      return
    }
    add.disabled = true
    api("/todos", {
      method: "POST",
      body: JSON.stringify({
        title: title.value.trim(),
        projectId: opts.fixedProject ?? ((project as HTMLSelectElement).value || ""),
        assignee: assignee.value.trim(),
        due: due.value,
        status: (status as HTMLSelectElement).value,
      }),
    })
      .then(() => {
        opts.onDone()
      })
      .catch((ex: Error) => {
        add.disabled = false
        err.textContent = ex.message
      })
  })
  return form
}

function todoRow(todo: TodoRow, onDone: () => void): HTMLElement {
  const meta = el(
    "p",
    { class: "meta" },
    todo.assignee ? `${t("tacheFaitePour")} ${todo.assignee}` : null,
    todo.assignee && todo.due ? " · " : null,
    todo.due ? `${t("echeance")} ${todo.due}` : null,
    todo.project_id && projectName(todo.project_id) ? el("span", { class: "chip" }, projectName(todo.project_id)) : null,
  )
  const idx = STATUS_ORDER.indexOf(todo.status as (typeof STATUS_ORDER)[number])
  const move = (dir: -1 | 1) => () => {
    const next = STATUS_ORDER[Math.min(Math.max(idx + dir, 0), STATUS_ORDER.length - 1)]!
    if (next === todo.status) return
    api(`/todos/${todo.id}`, { method: "PATCH", body: JSON.stringify({ status: next }) }).then(onDone).catch(() => {})
  }
  const back = el("button", { class: "btn ghost small", type: "button", title: "←", ariaLabel: statusLabel(STATUS_ORDER[Math.max(idx - 1, 0)]!), onclick: move(-1) }, "←")
  const fwd = el("button", { class: "btn ghost small", type: "button", title: "→", ariaLabel: statusLabel(STATUS_ORDER[Math.min(idx + 1, STATUS_ORDER.length - 1)]!), onclick: move(1) }, "→")
  const editBtn = el("button", { class: "btn ghost small", type: "button", onclick: () => row.replaceWith(todoEditForm(todo, onDone)) }, t("modifier"))
  const del = el("button", { class: "btn ghost small danger", type: "button" }, t("supprimer"))
  armDelete(del, () => {
    api(`/todos/${todo.id}`, { method: "DELETE" }).then(onDone).catch(() => (del.textContent = t("supprimer")))
  })
  const row: HTMLElement = el(
    "article",
    { class: `card todo ${todo.status}` },
    el("div", { class: "row spread" }, el("span", { class: "todo-title" }, todo.title), el("div", { class: "row" }, back, fwd, editBtn, del)),
    meta,
  )
  return row
}

function todoEditForm(todo: TodoRow, onDone: () => void): HTMLElement {
  openEditor()
  const title = el("input", { class: "input", type: "text", value: todo.title, ariaLabel: t("titre") })
  const assignee = el("input", { class: "input", type: "text", value: todo.assignee, placeholder: t("responsable"), ariaLabel: t("responsable") })
  const due = el("input", { class: "input", type: "date", value: todo.due, ariaLabel: t("echeance") })
  const err = el("p", { class: "field-error" })
  const save = el("button", { class: "btn primary small", type: "submit" }, t("enregistrer"))
  const cancel = el("button", { class: "btn ghost small", type: "button", onclick: () => { closeEditor(); onDone() } }, t("annuler"))
  const form = el("form", { class: "card editor compact" }, title, el("div", { class: "row wrap" }, assignee, due, err), el("div", { class: "row" }, save, cancel))
  form.addEventListener("submit", (e) => {
    e.preventDefault()
    if (!title.value.trim()) {
      err.textContent = t("titre")
      return
    }
    save.disabled = true
    api(`/todos/${todo.id}`, {
      method: "PATCH",
      body: JSON.stringify({ title: title.value.trim(), assignee: assignee.value.trim(), due: due.value }),
    })
      .then(() => {
        closeEditor()
        onDone()
      })
      .catch((ex: Error) => {
        save.disabled = false
        err.textContent = ex.message
      })
  })
  return form
}

function todoBoard(todos: TodoRow[], onDone: () => void): HTMLElement {
  const board = el("div", { class: "board" })
  for (const status of STATUS_ORDER) {
    const items = todos.filter((x) => x.status === status)
    const col = el(
      "section",
      { class: `board-col col-${status}` },
      el("h4", {}, `${statusLabel(status)} (${items.length})`),
      el("div", { class: "stack" }, ...(items.length ? items.map((x) => todoRow(x, onDone)) : [])),
    )
    board.append(col)
  }
  return board
}

// ── All notes ──────────────────────────────────────────────────────────────
type NotesFilter = { scope: "all" | "general" | "thread" | "project"; projectId: string; q: string }
const notesFilter: NotesFilter = { scope: "all", projectId: "", q: "" }

function chipBtn(label: string, active: boolean, onClick: () => void): HTMLElement {
  return el("button", { class: `chip-btn${active ? " active" : ""}`, type: "button", onclick: onClick }, label)
}

async function viewNotes() {
  const token = ++requestSeq
  // A re-render (route, filter chip, onDone) discards any open editor state.
  editorOpen = false
  pendingRefresh = false
  const hadSearchFocus = document.activeElement?.getAttribute("type") === "search"
  view.replaceChildren(loadingBox())
  try {
    const [projData] = await Promise.all([api<{ projects: ProjectRow[] }>("/projects?archived=1")])
    projects = projData.projects
    const q = new URLSearchParams({ limit: "200" })
    if (notesFilter.scope === "general") q.set("scope", "general")
    if (notesFilter.scope === "thread" && threadId) q.set("thread", threadId)
    if (notesFilter.scope === "project" && notesFilter.projectId) q.set("project", notesFilter.projectId)
    if (notesFilter.q.trim()) q.set("q", notesFilter.q.trim())
    const noteData = await api<{ notes: NoteRow[] }>(`/notes?${q.toString()}`)
    if (token !== requestSeq) return

    const search = el("input", { class: "input", type: "search", placeholder: t("chercher"), value: notesFilter.q, ariaLabel: t("recherche") })
    let searchTimer: ReturnType<typeof setTimeout> | null = null
    search.addEventListener("input", () => {
      if (searchTimer) clearTimeout(searchTimer)
      searchTimer = setTimeout(() => {
        notesFilter.q = search.value
        void viewNotes()
      }, 350)
    })
    const newBtn = el(
      "button",
      { class: "btn primary small", type: "button", onclick: () => { newBtn.disabled = true; editorSlot.replaceWith(noteEditor(null, notesFilter.scope === "project" ? notesFilter.projectId : "", notesFilter.scope === "thread" ? threadId : "", () => void viewNotes())) } },
      `＋ ${t("nouvelleNote")}`,
    )
    const editorSlot = el("div", {})
    const filters = el(
      "div",
      { class: "row wrap" },
      chipBtn(t("toutes"), notesFilter.scope === "all", () => {
        notesFilter.scope = "all"
        void viewNotes()
      }),
      chipBtn(t("generales"), notesFilter.scope === "general", () => {
        notesFilter.scope = "general"
        void viewNotes()
      }),
      threadId
        ? chipBtn(t("notesFil"), notesFilter.scope === "thread", () => {
            notesFilter.scope = "thread"
            void viewNotes()
          })
        : null,
    )
    const projSel = projectSelectEl(notesFilter.projectId, true, notesFilter.projectId)
    projSel.addEventListener("change", () => {
      notesFilter.scope = "project"
      notesFilter.projectId = (projSel as HTMLSelectElement).value
      void viewNotes()
    })
    filters.append(projSel)

    const pinned = noteData.notes.filter((n) => n.pinned)
    const rest = noteData.notes.filter((n) => !n.pinned)
    const render = (rows: NoteRow[]) =>
      rows.length ? rows.map((n) => noteCard(n, () => void viewNotes())) : [el("p", { class: "muted" }, t("aucuneNote"))]
    view.replaceChildren(
      el("div", { class: "row spread wrap" }, search, newBtn),
      editorSlot,
      el("div", { class: "row wrap" }, filters),
      ...(pinned.length ? [el("h3", {}, `★ ${t("epinglee")}`), el("div", { class: "stack" }, ...render(pinned))] : []),
      el("div", { class: "stack" }, ...render(rest)),
    )
    // Sandboxed frames refuse programmatic focus without real user
    // activation — skip it instead of logging a policy violation.
    if (hadSearchFocus && navigator.userActivation?.isActive) {
      search.focus()
      const caret = search.value.length
      search.setSelectionRange(caret, caret)
    }
  } catch (ex) {
    if (token !== requestSeq) return
    // The filtered project was deleted: clear the filter instead of looping on a 404.
    if (ex instanceof ApiError && ex.status === 404 && notesFilter.scope === "project") {
      notesFilter.scope = "all"
      notesFilter.projectId = ""
      void viewNotes()
      return
    }
    view.replaceChildren(errorBox((ex as Error).message))
  }
}

// ── All tasks ──────────────────────────────────────────────────────────────
async function viewTaches() {
  const token = ++requestSeq
  // A re-render (route, filter chip, onDone) discards any open editor state.
  editorOpen = false
  pendingRefresh = false
  view.replaceChildren(loadingBox())
  try {
    const [projData, todoData] = await Promise.all([
      api<{ projects: ProjectRow[] }>("/projects?archived=1"),
      api<{ todos: TodoRow[] }>("/todos?limit=500"),
    ])
    if (token !== requestSeq) return
    projects = projData.projects
    const board = todoBoard(todoData.todos, () => void viewTaches())
    const projSel = projectSelectEl("", true)
    projSel.addEventListener("change", () => {
      const id = (projSel as HTMLSelectElement).value
      const filtered = id ? todoData.todos.filter((x) => x.project_id === id) : todoData.todos
      board.replaceWith(todoBoard(filtered, () => void viewTaches()))
    })
    view.replaceChildren(
      taskForm({ onDone: () => void viewTaches() }),
      el("div", { class: "row wrap" }, el("span", { class: "muted small" }, `${t("parProjet")} : `), projSel),
      ...(todoData.todos.length ? [board] : [el("p", { class: "muted" }, t("aucuneTache"))]),
    )
  } catch (ex) {
    if (token === requestSeq) view.replaceChildren(errorBox((ex as Error).message))
  }
}

// ── Router ─────────────────────────────────────────────────────────────────
function setActiveTab(name: "projets" | "notes" | "taches") {
  for (const id of ["nav-projets", "nav-notes", "nav-taches"]) {
    const btn = document.getElementById(id)
    btn?.classList.toggle("active", id === `nav-${name}`)
  }
}

async function route() {
  // A fresh render discards any open editor; flush the deferred live refresh.
  editorOpen = false
  pendingRefresh = false
  const hash = location.hash || "#/projets"
  const projMatch = /^#\/projet\/([A-Za-z0-9\-]+)/.exec(hash)
  if (hash.startsWith("#/notes")) {
    setActiveTab("notes")
    await viewNotes()
  } else if (hash.startsWith("#/taches")) {
    setActiveTab("taches")
    await viewTaches()
  } else if (projMatch) {
    setActiveTab("projets")
    await viewProjet(projMatch[1]!)
  } else {
    setActiveTab("projets")
    await viewProjets()
  }
}

// ── Boot ───────────────────────────────────────────────────────────────────
async function boot() {
  const qs = new URLSearchParams(location.search).get("lang")
  const infoLang = (await window.openbot?.system?.info?.().catch(() => null))?.language
  lang = qs === "en" || qs === "fr" ? qs : infoLang === "en" ? "en" : infoLang === "fr" ? "fr" : navigator.language.toLowerCase().startsWith("fr") ? "fr" : "en"
  document.documentElement.lang = lang
  threadId = window.openbot?.context?.thread?.id ?? ""

  // Localize static chrome.
  document.title = t("appName")
  const brand = document.querySelector(".brand")
  if (brand) brand.textContent = `\u{1F4DD} ${t("appName")}`
  const labels: [string, Key][] = [
    ["nav-projets", "projets"],
    ["nav-notes", "notes"],
    ["nav-taches", "taches"],
  ]
  for (const [id, key] of labels) {
    const btn = document.getElementById(id)
    if (btn) btn.textContent = t(key)
  }
  const help = document.getElementById("btn-help")
  if (help) {
    help.title = "Guided tour / Visite guidée"
    help.addEventListener("click", () => window.openbot?.tours?.offer?.("decouverte"))
  }

  try {
    const me = await api<{ author: string }>("/me")
    author = me.author
    meEl.textContent = `${t("vous")} ${author || t("membre")}`
  } catch {
    meEl.textContent = ""
  }

  for (const id of ["nav-projets", "nav-notes", "nav-taches"]) {
    document.getElementById(id)?.addEventListener("click", () => {
      location.hash = `#/${id.slice(4)}`
    })
  }
  window.addEventListener("hashchange", () => void route())
  connectWs()
  await route()
}

void boot()
