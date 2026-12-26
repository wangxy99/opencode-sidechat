// This module has no desktop dependencies. Both the plugin and the isolated
// integration tests use these exact session operations.
import { chinese } from "./i18n.ts"
import type { Translate } from "./i18n.ts"
export type Rule = { action: string; resource: string; effect: "allow" | "ask" | "deny" }
export type Route = { id: string; serverId: string; directory: string; agent?: string }
export type Origin = { id: string; text: string; busy: boolean }
export type Model = { providerID: string; id: string; variant?: string }
export type Choice = { agent: "plan" | "build"; model?: Model }
export type ModelOption = Model & { name: string; variants: string[] }
export type Approval = { id: string; sessionID: string; action: string; resources: string[]; message?: string }
type Agent = { id: string; hidden?: boolean; mode: string; permissions: Rule[] }
type ModelInfo = Model & { name: string; enabled?: boolean; variants?: { id: string }[] }

// The service supplies "default" even when the client omitted the variant.
export function modelRef(model: Model, variant = model.variant): Model {
  const ref: Model = { providerID: model.providerID, id: model.id }
  if (variant && variant !== "default") ref.variant = variant
  return ref
}

export function sameModel(a: Model | undefined, b: Model | undefined) {
  return !!a && !!b && a.providerID === b.providerID && a.id === b.id
}

export function switchModel(next: ModelOption, previous?: Model) {
  return modelRef(next, previous?.variant && next.variants.includes(previous.variant) ? previous.variant : "")
}

export type Branch = {
  id: string
  original: Rule[] | null
  first?: string
  title?: string
  origin?: Origin
  merged: string[]
  native?: boolean
  pending?: { id: string; text: string; choice?: Choice }
  transfer?: { key: string; text: string; marker?: string }
  promoting?: string
}
export type Receipt = "matched" | "missing" | "conflict"
export type Message = {
  id: string
  type: string
  text?: string
  agent?: string
  time?: { completed?: number }
  outcome?: string
  error?: { message?: string }
  content?: { type: string; text?: string; name?: string }[]
}
export type Line = { id: string; role: "user" | "assistant"; text: string; done: boolean }
export type Scope = "answer" | "pair" | "all" | "summary"
export type Request = <T>(method: HttpMethod, path: string, body?: unknown) => Promise<T>
type Info = {
  id: string
  title?: string
  agent?: string
  model?: Model
  fork?: { sessionID: string; boundary?: { type: "through" | "before"; messageID: string } }
  permissions?: Rule[]
  time?: { archived?: number }
  location: { directory: string }
}
type Page = { data: Message[]; cursor?: { next?: string } }
type Reply<T> = { data: T }
type InboxItem = { id: string; sessionID: string; type: string; payload: { text?: string } }

function submission(side: Branch, key: string, text: string, t: Translate) {
  // Before v0.2 every transfer used the Simplified Chinese marker. Never
  // change an already confirmed payload when the desktop locale changes.
  const marker = side.transfer ? side.transfer.marker || chinese("marker") : t("marker")
  return { id: `msg_sidechat_${side.id}_${key}`, text: `${marker}\n${text.trim()}` }
}

function match(item: InboxItem | undefined, sessionID: string, expected: { id: string; text: string }, t: Translate): Receipt {
  if (item?.id !== expected.id || item.sessionID !== sessionID || item.type !== "user") {
    throw new Error(t("receipt"))
  }
  // A duplicate ID returns the first payload, even if the retry sent different text.
  return item.payload.text === expected.text ? "matched" : "conflict"
}

export function routeKey(route: Route) {
  return `${route.serverId}\n${route.id}`
}

export function brief(text: string, length = 80) {
  const clean = text.replace(/\s+/g, " ").trim()
  if (clean.length <= length) return clean
  return clean.slice(0, length).replace(/[\uD800-\uDBFF]$/, "") + "…"
}

// The last server record may be an idle marker or unfinished tool step.
// Anchor the card to a visible user question at or before the actual fork.
function origin(latest: Message[], fork: Info["fork"]): Origin | undefined {
  const edge = fork?.boundary
  if (!edge) return
  const index = latest.findIndex(m => m.id === edge.messageID)
  if (index < 0) return
  const snapshot = latest.slice(index + (edge.type === "before" ? 1 : 0))
  const question = snapshot.find(m => m.type === "user" && m.text?.trim())
  if (!question) return
  const last = snapshot[0]
  const busy = last.type === "user" || (last.type === "assistant" && !last.time?.completed)
  return { id: question.id, text: brief(question.text!), busy }
}

export function readOnly(agent: Rule[], original: Rule[] | null): Rule[] {
  const rules: Rule[] = [{ action: "*", resource: "*", effect: "deny" }]
  // OpenCode evaluates the last matching rule. Replay only these three
  // actions to identify the legacy overlay, preserving path restrictions.
  for (const rule of [...agent, ...(original || [])]) {
    for (const action of ["read", "grep", "glob"]) {
      const pattern = rule.action.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".")
      if (!new RegExp(`^${pattern}$`).test(action)) continue
      rules.push({ action, resource: rule.resource, effect: rule.effect === "allow" ? "allow" : "deny" })
    }
  }
  return rules
}

function sameRules(expected: Rule[], actual: Rule[] = []) {
  return expected.length === actual.length && expected.every((p, i) =>
    p.action === actual[i].action && p.resource === actual[i].resource && p.effect === actual[i].effect)
}

export function toLines(messages: Message[]): Line[] {
  const result: Line[] = []
  for (const m of messages) {
    if (m.type === "user" && m.text) result.push({ id: m.id, role: "user", text: m.text, done: true })
    if (m.type !== "assistant") continue
    const text = (m.content || []).filter(p => p.type === "text").map(p => p.text).join("\n\n").trim()
    if (text) result.push({ id: m.id, role: "assistant", text, done: !!m.time?.completed && !m.error })
  }
  return result
}

export function excerpt(lines: Line[], selected: string, scope: Scope, t = chinese) {
  const index = lines.findIndex(m => m.id === selected && m.role === "assistant" && m.done)
  if (index < 0) throw new Error(t("selectAnswer"))
  if (scope === "answer") return lines[index].text
  let items = lines.filter(m => m.done)
  if (scope === "pair") {
    const question = lines.slice(0, index).reverse().find(m => m.role === "user")
    if (!question) throw new Error(t("noQuestion"))
    items = [question, lines[index]]
  }
  return items.map(m => t(m.role === "user" ? "q" : "a") + m.text).join("\n\n")
}

export function mergeKey(lines: Line[], selected: string, scope: Scope) {
  return scope === "pair" || scope === "answer" ? selected : `${scope}_${lines[lines.length - 1].id}`
}

export function sessions(route: Route, request: Request, encode: (s: string) => string, t = chinese) {
  const main = `/api/session/${route.id}`
  const path = (side: Branch) => `/api/session/${side.id}`

  async function check(side: Branch) {
    if (!/^ses_[\w-]+$/.test(side.id) || side.id === route.id) throw new Error(t("invalid"))
    const { data } = await request<Reply<Info>>("GET", path(side))
    if (data.id !== side.id || data.fork?.sessionID !== route.id || data.time?.archived) {
      throw new Error(t("wrongSource"))
    }
    return data
  }

  async function fork(): Promise<Branch> {
    const latest = await request<Page>("GET", `${main}/message?order=desc&limit=4`)
    if (!latest.data.length) throw new Error(t("first"))
    // A long tool run can contain many large records after the last question.
    // Ask for just the latest user message instead of paging through tool output.
    const snapshot = latest.data.slice()
    if (!snapshot.some(m => m.type === "user")) {
      const questions = await request<Page>("GET", `${main}/message?type=user&order=desc&limit=1`)
      if (questions.data[0]?.type === "user") snapshot.push(questions.data[0])
    }
    const { data } = await request<Reply<Info>>("POST", `${main}/fork`, {})
    if (!data?.id || data.id === route.id || data.fork?.sessionID !== route.id) {
      throw new Error(t("badFork"))
    }
    let source = origin(snapshot, data.fork)
    if (!source && data.fork.boundary) {
      // The main session can add a message between our read and the fork.
      // Only use a page containing the actual boundary, and keep the fork
      // even if the optional preview cannot be fetched.
      try {
        const recent = await request<Page>("GET", `${main}/message?order=desc&limit=4`)
        source = origin(recent.data, data.fork)
      } catch { /* The panel can display the session title alone. */ }
    }
    return { id: data.id, original: data.permissions || null, merged: [], origin: source, native: true }
  }

  const location = (directory: string) => `?location[directory]=${encode(directory)}`
  async function models(directory: string): Promise<ModelOption[]> {
    const { data } = await request<Reply<ModelInfo[]>>("GET", "/api/model" + location(directory))
    // Keep provider headers, settings and request bodies out of plugin state.
    return data.filter(m => m.enabled !== false).map(m => ({
      providerID: m.providerID, id: m.id, name: m.name || m.id,
      variants: (m.variants || []).map(v => v.id).filter(id => id && id !== "default"),
    }))
  }

  async function catalog(side?: Branch) {
    const info = side ? await check(side) : (await request<Reply<Info>>("GET", main)).data
    const directory = info.location.directory
    const list = await models(directory)
    const model = info.model || (await request<Reply<ModelInfo | null>>("GET", "/api/model/default" + location(directory))).data
    return { list, model: model ? modelRef(model) : undefined }
  }

  async function verifyLegacy(side: Branch, info: Info, agents?: Agent[]) {
    if (side.native) throw new Error(t("permissions"))
    if (sameRules(readOnly([], null), info.permissions)) return
    const list = agents || (await request<Reply<Agent[]>>("GET", "/api/agent" + location(info.location.directory))).data
    const previous = list.find(a => a.id === (info.agent || route.agent))
    if (!previous || !sameRules(readOnly(previous.permissions, side.original), info.permissions)) {
      throw new Error(t("permissions"))
    }
  }

  async function prompt(side: Branch, id: string, text: string, beforeSend?: (applied: Choice) => void,
    selection: Choice = { agent: "plan" }) {
    const info = await check(side)
    const directory = info.location.directory
    const agents = (await request<Reply<Agent[]>>("GET", "/api/agent" + location(directory))).data
    const { agent, model } = side.pending?.choice || selection
    if ((agent !== "plan" && agent !== "build") ||
        !agents.some(a => a.id === agent && !a.hidden && (a.mode === "primary" || a.mode === "all"))) {
      throw new Error(t("noAgent"))
    }
    const oldRetry = !!side.pending && !side.pending.choice
    const wanted = oldRetry ? info.model : model || info.model
    if (wanted) {
      const entry = (await models(directory)).find(m => sameModel(m, wanted))
      if (!entry || (modelRef(wanted).variant && !entry.variants.includes(wanted.variant!))) {
        throw new Error(t("noModel"))
      }
    }
    // A v0.2 retry was confirmed under stricter rules. Never replay it as
    // a native Plan/Build request. A fresh send can migrate a known overlay.
    const permissions = oldRetry ? info.permissions || [] : side.original || []
    const restore = !sameRules(permissions, info.permissions)
    if (restore || oldRetry) await verifyLegacy(side, info, agents)
    const active = await request<Reply<Record<string, unknown>>>("GET", "/api/session/active")
    if (active.data[side.id]) throw new Error(t("busy"))
    // Recognizing a legacy overlay depends on the previous agent. Complete
    // that step first so a dropped /agent response cannot strand the chat.
    // The first title was already written before a pending prompt was saved.
    const rename = !side.first && !side.pending
    if (rename || restore) await request("PATCH", path(side), {
      ...(rename ? { title: t("side") + " · " + brief(text, 36) } : {}), ...(restore ? { permissions } : {}),
    })
    if (!oldRetry && agent !== info.agent) await request("POST", `${path(side)}/agent`, { agent })
    if (!oldRetry && wanted && (!sameModel(info.model, wanted) || modelRef(wanted).variant !== (info.model && modelRef(info.model).variant))) {
      await request("POST", `${path(side)}/model`, { model: modelRef(wanted) })
    }
    const applied = await check(side)
    if (!sameRules(permissions, applied.permissions)) {
      throw new Error(t("permissions"))
    }
    if ((!oldRetry && applied.agent !== agent) || (wanted && (!sameModel(wanted, applied.model) ||
        modelRef(wanted).variant !== modelRef(applied.model!).variant))) throw new Error(t("notApplied"))
    if (!oldRetry) side.native = true
    // A new fork has a synthetic notice waiting. Consume it in the same
    // turn as the question: queue here would run a paid notice-only turn.
    beforeSend?.({ agent, model: wanted && modelRef(wanted) })
    const { data } = await request<Reply<InboxItem>>("POST", `${path(side)}/prompt`, { id, text, delivery: "steer" })
    if (match(data, side.id, { id, text }, t) !== "matched") throw new Error(t("mismatch"))
  }

  async function approvals(side: Branch) {
    const { data } = await request<Reply<Approval[]>>("GET", `${path(side)}/permission`)
    return data.filter(a => a.sessionID === side.id && /^per_[\w-]+$/.test(a.id))
  }

  async function decide(side: Branch, approval: Approval, decision: "once" | "reject") {
    await check(side)
    const pending = (await approvals(side)).find(a => a.id === approval.id)
    if (!pending || approval.sessionID !== side.id || pending.action !== approval.action ||
        JSON.stringify(pending.resources) !== JSON.stringify(approval.resources) || pending.message !== approval.message) {
      throw new Error(t("expired"))
    }
    await request("POST", `${path(side)}/permission/${pending.id}/reply`, { decision })
  }

  // Read the queue first: a user prompt moves from inbox to history, never backwards.
  // Only a specific missing-message response permits an explicit retry.
  async function receipt(side: Branch): Promise<Receipt> {
    const target = side.transfer ? route.id : side.id
    const expected = side.transfer ? submission(side, side.transfer.key, side.transfer.text, t) : side.pending
    if (!expected || !/^msg_[\w-]+$/.test(expected.id)) throw new Error(t("badPending"))
    const base = `/api/session/${target}`
    const inbox = await request<Reply<InboxItem[]>>("GET", `${base}/inbox`)
    const item = inbox.data.find(m => m.id === expected.id)
    if (item) return match(item, target, expected, t)
    try {
      const { data } = await request<Reply<Message>>("GET", `${base}/message/${expected.id}`)
      if (data.id !== expected.id || data.type !== "user") throw new Error(t("badHistory"))
      return data.text === expected.text ? "matched" : "conflict"
    } catch (error) {
      if ((error as { code?: string })?.code === "MessageNotFoundError") return "missing"
      throw error
    }
  }

  async function history(side: Branch) {
    const info = await check(side)
    const messages: Message[] = []
    let query = "order=desc&limit=60"
    // A fork rewrites inherited message IDs. Only the first prompt we sent
    // can be trusted as the lower bound, even with paginated history.
    while (side.first) {
      const page = await request<Page>("GET", `${path(side)}/message?${query}`)
      const boundary = page.data.findIndex(m => m.id === side.first && m.type === "user")
      if (boundary >= 0) {
        messages.push(...page.data.slice(0, boundary + 1))
        break
      }
      const next = page.cursor?.next
      if (!page.data.length || !next || query === `cursor=${encode(next)}`) {
        messages.length = 0
        break
      }
      messages.push(...page.data)
      query = `cursor=${encode(next)}`
    }
    const inbox = await request<Reply<InboxItem[]>>("GET", `${path(side)}/inbox`)
    const pending = inbox.data.filter(m => m.type === "user")
    const active = await request<Reply<Record<string, unknown>>>("GET", "/api/session/active")
    const busy = !!active.data[side.id] || pending.length > 0
    const latest = messages.find(m => m.type === "assistant" || m.type === "user")
    const error = messages[0]?.outcome === "interrupted" ? t("stopped") :
      latest?.error?.message || (messages[0]?.outcome === "failed" ? t("failed") : "")
    const lines = toLines(messages.reverse())
    for (const item of pending) {
      if (!lines.some(m => m.id === item.id)) {
        lines.push({ id: item.id, role: "user", text: item.payload.text || "", done: false })
      }
    }
    const approval = (await approvals(side))[0]
    // The list endpoint returns only pending forms, without the detail endpoint's state.
    const forms = !approval
      ? await request<Reply<{ sessionID: string }[]>>("GET", `${path(side)}/form`)
      : undefined
    const question = !!forms?.data.some(f => f.sessionID === side.id)
    return { lines, busy, error, approval, question, runningAgent: busy ? info.agent : undefined }
  }

  async function interrupt(side: Branch) {
    await check(side)
    await request("POST", `${path(side)}/interrupt`, {})
  }

  async function summarize(side: Branch, text: string) {
    await check(side)
    const reply = await request<Reply<{ text: string }>>("POST", `${path(side)}/generate`, {
      prompt: `${t("prompt")}\n\n${text}`,
    })
    if (!reply.data.text.trim()) throw new Error(t("emptySummary"))
    return reply.data.text.trim()
  }

  async function merge(side: Branch, key: string, text: string) {
    if (!text.trim() || side.merged.includes(key)) throw new Error(t("emptyMerge"))
    if (side.transfer && (side.transfer.key !== key || side.transfer.text !== text)) {
      throw new Error(t("checkLast"))
    }
    await check(side)
    // Retrying after a lost response reuses the server's idempotency key.
    const message = submission(side, key, text, t)
    const { data } = await request<Reply<InboxItem>>("POST", `${main}/prompt`, {
      ...message, delivery: "queue",
      metadata: { sidechat: { sessionID: side.id, source: key } },
    })
    if (match(data, route.id, message, t) !== "matched") throw new Error(t("mergeConflict"))
    side.merged.push(key)
  }

  async function promote(side: Branch, title: string) {
    if (!title.trim()) throw new Error(t("needTitle"))
    const info = await check(side)
    // The desktop JSON bridge can omit a null field. [] explicitly clears
    // our override when the original session used only agent defaults.
    const permissions = (side.native ? info.permissions : side.original) || []
    const restore = !sameRules(permissions, info.permissions)
    if (restore) await verifyLegacy(side, info)
    // A previous attempt may have committed before the connection failed.
    if (info.title === title.trim() && !restore) return
    await request("PATCH", path(side), { title: title.trim(), ...(restore ? { permissions } : {}) })
    const updated = await check(side)
    if (!sameRules(permissions, updated.permissions)) {
      throw new Error(t("restoreFailed"))
    }
    if (updated.title !== title.trim()) throw new Error(t("titleFailed"))
  }

  async function archive(side: Branch) {
    await check(side)
    await request("PATCH", path(side), { archived: true })
  }

  return { fork, catalog, prompt, approvals, decide, receipt, history, interrupt, merge, summarize, promote, archive }
}
