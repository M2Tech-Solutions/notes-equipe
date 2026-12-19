// Tour + manifest contract tests (bilingual guided tour is mandatory for the
// kind: "app" tab; every tour target must exist in the shipped UI sources).
import { expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import manifest from "../open-bot.plugin.json"

type Tour = {
  id?: unknown
  version?: unknown
  title?: Record<string, unknown>
  steps?: {
    id?: unknown
    page?: unknown
    target?: unknown
    title?: Record<string, unknown>
    description?: Record<string, unknown>
  }[]
}

const tour = JSON.parse(readFileSync(new URL("../tour.json", import.meta.url), "utf8")) as Tour
const html = readFileSync(new URL("../server/index.html", import.meta.url), "utf8")
const appTs = readFileSync(new URL("../server/app.ts", import.meta.url), "utf8")

const bilingual = (value: Record<string, unknown> | undefined) =>
  typeof value?.en === "string" &&
  (value.en as string).length > 0 &&
  typeof value?.fr === "string" &&
  (value.fr as string).length > 0

test("tour declares id, version and bilingual title", () => {
  expect(tour.id).toBe("decouverte")
  expect(typeof tour.version).toBe("number")
  expect((tour.version as number) >= 1).toBe(true)
  expect(bilingual(tour.title)).toBe(true)
})

test("every step is bilingual, on the app page, with unique ids and existing targets", () => {
  const steps = tour.steps ?? []
  expect(steps.length).toBeGreaterThanOrEqual(1)
  const ids = new Set<string>()
  for (const step of steps) {
    expect(typeof step.id).toBeString()
    ids.add(step.id as string)
    expect(step.page).toBe("app:notes-equipe")
    expect(typeof step.target).toBeString()
    expect(bilingual(step.title)).toBe(true)
    expect(bilingual(step.description)).toBe(true)
  }
  expect(ids.size).toBe(steps.length)
})

test("every tour target matches exactly one data-ob-tour attribute in the UI sources", () => {
  const combined = html + appTs
  for (const step of tour.steps ?? []) {
    const target = step.target as string
    const re = new RegExp(`data-ob-tour=["']${target}["']`, "g")
    const count = (combined.match(re) ?? []).length
    expect(count, `target ${target} must exist exactly once (index.html or app.ts)`).toBe(1)
    expect(html.includes(`data-ob-tour="${target}"`), `target ${target} should be a static header control in index.html`).toBe(true)
  }
})

test("manifest wires the tour with first-open trigger and the declared tab exists", () => {
  const dashboard = manifest.dashboard as {
    tours?: { id?: string; source?: string; trigger?: string; title?: string }[]
    tabs?: { id?: string; kind?: string }[]
  }
  const tourDecl = (dashboard.tours ?? []).find((x) => x.id === "decouverte")
  expect(tourDecl?.source).toBe("tour.json")
  expect(tourDecl?.trigger).toBe("first-open")
  expect(tourDecl?.title).toBe("English · Français")
  expect((dashboard.tabs ?? []).some((tab) => tab.id === "notes-equipe" && tab.kind === "app")).toBe(true)
})

test("dashboard database tables all declare primary keys and unique index names", () => {
  const tables = (manifest.dashboard as { database?: { tables?: { name: string; columns: { name: string; primaryKey?: boolean }[]; indexes?: { name: string }[] }[] } }).database?.tables ?? []
  expect(tables.length).toBeGreaterThanOrEqual(3)
  const indexNames = new Set<string>()
  for (const table of tables) {
    expect(table.columns.some((c) => c.primaryKey), `table ${table.name} needs a primary key`).toBe(true)
    for (const idx of table.indexes ?? []) {
      expect(indexNames.has(idx.name), `index name ${idx.name} must be globally unique`).toBe(false)
      indexNames.add(idx.name)
    }
    expect(indexNames.has(table.name), "index names must differ from table names").toBe(false)
  }
})

test("chat action and badge are declared against the app tab", () => {
  const dashboard = manifest.dashboard as {
    actions?: { id?: string; tab?: string; context?: string[]; badge?: boolean }[]
  }
  const action = (dashboard.actions ?? []).find((x) => x.id === "note-fil")
  expect(action?.tab).toBe("notes-equipe")
  expect(action?.context).toContain("thread")
  expect(action?.badge).toBe(true)
})
