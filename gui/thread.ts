import { brief, excerpt, mergeKey, modelRef, routeKey, sessions } from "./core.ts"
import type { Approval, Branch, Choice, Line, ModelOption, Receipt, Request, Scope } from "./core.ts"
import type { Key, Translate } from "./i18n.ts"

type Saved = { side?: Branch; draft: string; stamp: string; updated?: number; choice?: Choice }
type Picker = "mode" | "model" | "effort"
export type Threads = Record<string, Saved>
// The original unsuffixed key stays valid. Never move or delete a legacy
// binding just because a newer desktop window has opened its panel.
export function historyEntries(records: Threads, route: string) {
  return Object.entries(records)
    .filter(([key, item]) => (key === route || key.startsWith(route + "\n")) && (item.side || item.draft.trim()))
    .sort((a, b) => (b[1].updated || 0) - (a[1].updated || 0))
}
type Dialog =
  | { type: "merge"; answer: string; scope: Scope; key: string; edits: Partial<Record<Scope, string>> }
  | { type: "promote" | "archive" | "detach" | "retry" }
type EventData = {
  sessionID?: string
  form?: { sessionID: string }
  assistantMessageID?: string
  delta?: string
  error?: { message?: string }
}

export type Thread = ReturnType<typeof createThread>

export function createThread(ctx: WindowContext, main: Session, store: StoreValue<Threads>,
  key: string, t: Translate, selected: () => boolean, change: () => void) {
  const server = ctx.GetService("Server")
  const host = ctx.GetService("Sessions")
  const system = ctx.GetService("System")
  const toast = ctx.GetService("Toast")
  const record = store.Get()[key]
  const input = ctx.CreateEditor(record?.draft || "")
  const edit = ctx.CreateEditor()
  const search = ctx.CreateEditor()
  function initial(): Choice {
    const model = ctx.GetService("Composer").Model() || main
    return { agent: "plan", model: model.providerId && model.modelId ?
      modelRef({ providerID: model.providerId, id: model.modelId, variant: model.variant }) : undefined }
  }
  const state = {
    side: record?.side as Branch | undefined,
    choice: record?.choice || (record?.side ? { agent: "plan" } as Choice : initial()),
    picker: undefined as Picker | undefined,
    models: [] as (ModelOption & { provider: string })[],
    catalogError: "",
    approval: undefined as Approval | undefined,
    question: false,
    lines: [] as Line[],
    dialog: undefined as Dialog | undefined,
    ready: !record?.side,
    running: false,
    runningAgent: undefined as string | undefined,
    action: "" as Key | "",
    error: "",
    status: "",
    notice: "",
    receipt: "" as "" | Receipt,
  }
  const request: Request = async (method, path, body) => {
    if (method !== "GET") checkVersion()
    const res = await server.RequestAsync(method, path, body, {
      server: main.serverId, timeout: path.endsWith("/generate") ? 180 : 30,
    })
    if (!res.ok) {
      if (res.status === 0 || res.status === 502 || res.status === 503 || res.status === 504) {
        if (path.endsWith("/fork")) throw new Error(t("lostFork"))
        if (method === "PATCH" && state.side?.promoting) {
          throw new Error(t("lostPromotion"))
        }
        throw new Error(t("disconnected"))
      }
      const reason = res.json?.error?.message || res.json?.message || res.error || t("checkAccess")
      const code = res.status === 404 ? res.json?._tag : undefined
      throw Object.assign(new Error(`${t("requestFailed")} (${res.status}): ${reason}`), { code })
    }
    return res.json
  }
  const api = sessions(main, request, s => server.EncodeUri(s), t)
  let lastDraft = record?.draft || ""
  let stamp: string | undefined = record?.stamp
  let command = ""
  let revision = 0
  let loading = false
  let disposed = false
  let scheduled: TaskHandle | undefined
  let hideNotice: TaskHandle | undefined
  let catalogVersion = 0

  function loadModels() {
    const version = ++catalogVersion
    const side = state.side
    task.spawn(async () => {
      try {
        const { list, model } = await api.catalog(side)
        if (disposed || version !== catalogVersion || side !== state.side) return
        const models = ctx.GetService("Models")
        state.models = list.map(m => ({ ...m, provider: models.Get(m.providerID, m.id)?.providerName || m.providerID }))
        if (!state.choice.model && model) state.choice = { ...state.choice, model }
        state.catalogError = list.length ? "" : t("noModel")
      } catch (error) {
        if (disposed || version !== catalogVersion) return
        state.catalogError = error instanceof Error ? error.message : t("noModel")
      }
      change()
    })
  }

  function toggle(picker: Picker) {
    if (!current() || state.action || state.dialog || pending() || state.side?.promoting) return
    state.picker = state.picker === picker ? undefined : picker
    search.SetText("")
    if (state.picker === "model") {
      loadModels()
      task.defer(() => { if (current() && state.picker === "model") search.Focus() })
    }
    change()
  }

  function choose(choice: Choice) {
    if (!current() || state.action || state.dialog || pending() || state.side?.promoting) return
    state.picker = undefined
    state.choice = choice
    try { save() } catch (error) { fail(error) }
    task.defer(() => { if (current() && !state.dialog) input.Focus() })
    change()
  }

  // Host toasts can cover the input field while the user keeps typing.
  function notify(text: string) {
    if (!current()) return toast.Info(text)
    if (hideNotice) task.cancel(hideNotice)
    state.notice = text
    change()
    hideNotice = task.delay(3, () => {
      hideNotice = undefined
      state.notice = ""
      change()
    })
  }

  function checkVersion() {
    if (store.Get()[key]?.stamp !== stamp) throw new Error(t("changed"))
  }

  function pending() {
    return state.side?.pending || state.side?.transfer
  }

  function save() {
    checkVersion()
    const data = { ...store.Get() }
    lastDraft = input.Text()
    if (!state.side && !lastDraft.trim()) {
      stamp = undefined
      delete data[key]
    } else {
      stamp = system.RandomId()
      data[key] = { side: state.side, draft: lastDraft, stamp, updated: system.Now(), choice: state.choice }
    }
    store.Set(data)
  }

  // The host can load the store after panel creation, and shares it across
  // windows. Invalidate outstanding reads and any preview for a replaced fork.
  function sync(saved: Saved | undefined) {
    if (stamp === saved?.stamp || state.action) return
    stamp = saved?.stamp
    command = ""
    revision++
    const replaced = saved?.side?.id !== state.side?.id
    const previous = pending()
    state.side = saved?.side
    state.choice = saved?.choice || initial()
    state.picker = undefined
    if (replaced || previous || pending()) {
      state.receipt = ""
      state.dialog = undefined
    }
    lastDraft = saved?.draft || ""
    if (lastDraft !== input.Text()) input.SetText(lastDraft)
    if (replaced || state.side?.promoting) {
      state.approval = undefined
      state.question = false
      loadModels()
      state.dialog = undefined
      state.lines = []
      state.ready = !state.side
      state.running = false
      state.error = ""
      state.status = ""
      if (state.side?.promoting) open("promote")
    }
    refresh()
    change()
  }

  function current() {
    const route = host.Routed()
    return !disposed && selected() && !!route && routeKey(route) === routeKey(main)
  }

  function fail(error: unknown) {
    state.error = error instanceof Error ? error.message : String(error)
    change()
  }

  function run(action: Key, fn: () => Promise<void>) {
    if (state.action || !current()) return
    revision++
    state.error = ""
    state.status = ""
    state.action = action
    state.picker = undefined
    change()
    task.spawn(async () => {
      try {
        await fn()
      } catch (error) {
        fail(error)
      } finally {
        state.action = ""
        sync(store.Get()[key])
        change()
      }
    })
  }

  function received(side: Branch) {
    checkVersion()
    if (side.transfer) {
      if (!side.merged.includes(side.transfer.key)) side.merged.push(side.transfer.key)
      delete side.transfer
      notify(t("received"))
    } else if (side.pending) {
      const text = side.pending.text
      delete side.pending
      if (input.Text().trim() === text) input.SetText("")
    }
    state.receipt = ""
    state.error = ""
    if (state.dialog?.type === "retry") {
      state.dialog = undefined
      edit.SetText("")
    }
    save()
  }

  // Events provide immediate text. A full read reconciles after a terminal
  // event, missed event, reconnect or reload. Never replace fresher deltas.
  function refresh(wait = 0) {
    if (disposed || !state.side || (scheduled && wait > 0)) return
    if (scheduled) task.cancel(scheduled)
    scheduled = task.delay(wait, async () => {
      scheduled = undefined
      const side = state.side
      if (!side) return
      if (loading || state.action) {
        refresh(0.4)
        return
      }
      const at = revision
      loading = true
      try {
        const result = await api.history(side)
        if (side !== state.side || revision !== at) return
        state.lines = result.lines
        state.approval = result.approval
        state.question = !!result.question
        if (state.approval || state.question) state.picker = undefined
        state.running = result.busy
        state.runningAgent = result.runningAgent
        state.ready = true
        state.status = result.error
        if (pending()) {
          const receipt = await api.receipt(side)
          if (side !== state.side || revision !== at) return
          if (receipt === "matched") {
            const missingLine = side.pending && !state.lines.some(m => m.id === side.pending?.id)
            received(side)
            if (missingLine) refresh()
          } else {
            state.receipt = receipt
            state.error = ""
          }
        }
        change()
        if (command) {
          const text = command
          command = ""
          if (current() && input.Text() === text && !state.running) send()
        }
      } catch (error) {
        command = ""
        if (state.side === side && revision === at) {
          state.receipt = ""
          fail(error)
        }
      } finally {
        loading = false
        if (state.side && (state.running || state.approval || state.question || revision !== at)) refresh(revision !== at ? 0.3 : 4)
      }
    })
  }

  function onEvent(event: ServerEvent<EventData>) {
    // form.created carries the session on the nested Form.Info object.
    const sessionID = event.data?.sessionID ?? event.data?.form?.sessionID
    if (!state.side || event.serverId !== main.serverId || sessionID !== state.side.id) return
    const { assistantMessageID, delta } = event.data
    if (event.type === "session.text.delta" && assistantMessageID && delta) {
      revision++
      state.running = true
      const last = state.lines[state.lines.length - 1]
      if (last?.id === assistantMessageID) last.text += delta
      else state.lines.push({ id: assistantMessageID, role: "assistant", text: delta, done: false })
      state.status = ""
      change()
    } else if (event.type.startsWith("permission.") || event.type.startsWith("form.")) {
      revision++
      refresh()
    } else if (event.type === "session.execution.started") {
      revision++
      state.running = true
      change()
    } else if (event.type.startsWith("session.execution.")) {
      revision++
      state.status = event.data.error?.message || ""
      refresh()
    }
  }

  function ask(text: string) {
    const draft = input.Text()
    input.SetText(draft.trim() ? draft + "\n" + text : text)
    if (draft.trim() || state.action || state.running || state.dialog || state.side?.promoting || pending()) {
      notify(t("appended"))
    } else if (!state.ready) {
      command = text
      refresh()
    } else send()
  }

  async function submit(side: Branch, text: string) {
    const id = side.pending?.id || `msg_${system.RandomId().replace(/-/g, "")}`
    try {
      // A failed permission check never attempted a prompt. Leave the draft editable.
      await api.prompt(side, id, text, applied => {
        if (!side.first) {
          side.first = id
          side.title = brief(text, 48)
        }
        if (!side.pending) {
          state.choice = applied
          side.pending = { id, text, choice: applied }
        }
        save()
        state.running = true
        state.runningAgent = applied.agent
        if (!state.lines.some(m => m.id === id)) state.lines.push({ id, role: "user", text, done: false })
        change()
      }, state.choice)
      received(side)
    } catch (error) {
      state.running = false
      throw error
    } finally {
      refresh()
    }
  }

  function send() {
    const text = input.Text().trim()
    if (!text || !state.ready || state.running || state.dialog || state.approval || state.question || state.side?.promoting || pending()) return
    flush()
    run("sending", async () => {
      if (!state.side) {
        state.side = await api.fork()
        save()
        if (!state.models.length) loadModels()
      }
      await submit(state.side, text)
    })
  }

  function decide(approval: Approval, decision: "once" | "reject") {
    const side = state.side
    if (!side || state.approval?.id !== approval.id) return
    run("submitting", async () => {
      try {
        await api.decide(side, approval, decision)
        state.approval = undefined
      } finally { refresh() }
    })
  }

  function answerInTab() {
    if (state.question && state.side && current()) {
      ctx.GetService("Tabs").Open({ server: main.serverId, sessionId: state.side.id })
    }
  }

  function stop() {
    const side = state.side
    if (!side || !state.running) return
    run("stopping", async () => {
      await api.interrupt(side)
      refresh()
    })
  }

  function dismiss() {
    if (state.action) return
    if (state.dialog?.type !== "retry") state.error = ""
    state.dialog = undefined
    edit.SetText("")
    change()
  }

  function preview(answer: string, scope: Scope) {
    const side = state.side
    if (!side || state.action || state.running || pending() || side.promoting) return
    const dialog = state.dialog
    const edits = dialog?.type === "merge" ? dialog.edits : {}
    if (dialog?.type === "merge") edits[dialog.scope] = edit.Text()
    const show = (text: string) => {
      state.dialog = { type: "merge", scope, answer, key: mergeKey(state.lines, answer, scope), edits }
      edit.SetText(text)
      task.defer(() => { if (current() && state.dialog?.type === "merge") edit.Focus() })
      change()
    }
    try {
      if (edits[scope] !== undefined) return show(edits[scope])
      const content = excerpt(state.lines, answer, scope, t)
      if (scope === "summary") {
        run("summarizing", async () => show(await api.summarize(side, content)))
      } else show(content)
    } catch (error) { fail(error) }
  }

  function open(type: "promote" | "archive" | "detach" | "retry") {
    if (!state.side || state.action) return
    if (pending() && type !== "retry" && type !== "detach") return
    if (type === "retry" && !pending()) return
    if (type === "archive" && state.side.promoting) return
    state.dialog = { type }
    if (type === "retry" && !state.receipt) refresh()
    if (type === "promote") {
      const first = state.lines.find(m => m.role === "user")?.text || main.title
      edit.SetText(state.side.promoting || first.replace(/\s+/g, " ").slice(0, 48))
    }
    change()
  }

  function resolvePending(retry: boolean) {
    const side = state.side
    const previous = state.receipt
    if (!side || state.running || !pending() || !previous || state.dialog?.type !== "retry") return
    if (retry && previous !== "missing") return
    run("verifyingAction", async () => {
      state.receipt = ""
      try {
        // A delayed delivery can arrive while the confirmation page is open.
        const result = await api.receipt(side)
        checkVersion()
        if (result === "matched") return received(side)
        if (result !== previous) {
          state.receipt = result
          return
        }
        if (retry) {
          if (side.pending) await submit(side, side.pending.text)
          else if (side.transfer) await transfer(side, side.transfer.key, side.transfer.text)
          return
        }
        if (result === "conflict") {
          if (side.transfer && !side.merged.includes(side.transfer.key)) side.merged.push(side.transfer.key)
        } else if (side.pending && side.first === side.pending.id) {
          delete side.first
          delete side.title
        }
        delete side.pending
        delete side.transfer
        state.dialog = undefined
        edit.SetText("")
        save()
      } finally {
        refresh()
      }
    })
  }

  async function transfer(side: Branch, source: string, text: string) {
    if (!side.transfer) side.transfer = { key: source, text, marker: t("marker") }
    save()
    try {
      await api.merge(side, source, text)
      received(side)
    } catch (error) {
      state.dialog = { type: "retry" }
      refresh()
      throw error
    }
  }

  function confirm() {
    const side = state.side
    const dialog = state.dialog
    if (!side || !dialog || (state.running && dialog.type !== "detach")) return
    if (dialog.type === "retry") return resolvePending(true)
    if (pending() && dialog.type !== "detach") return
    const text = edit.Text().trim()
    run("submitting", async () => {
      if (dialog.type === "merge") {
        if (!text || side.merged.includes(dialog.key)) return
        await transfer(side, dialog.key, text)
      } else {
        if (dialog.type === "promote") {
          if (!text) throw new Error(t("needTitle"))
          side.promoting = text
          save()
          await api.promote(side, text)
        }
        if (dialog.type === "archive") await api.archive(side)
        revision++
        state.side = undefined
        state.choice = initial()
        state.approval = undefined
        state.question = false
        loadModels()
        state.lines = []
        state.ready = true
        state.running = false
        state.receipt = ""
        save()
        if (dialog.type === "promote") {
          task.defer(() => {
            if (current()) ctx.GetService("Tabs").Open({ server: main.serverId, sessionId: side.id })
            else toast.Success(t("promoted"), text)
          })
        }
      }
      state.dialog = undefined
      edit.SetText("")
      if (dialog.type === "merge") task.defer(() => { if (current()) input.Focus() })
    })
  }

  function flush() {
    if (input.Text() !== lastDraft) {
      try { save() } catch (error) { fail(error) }
    }
  }
  const draftChanged = input.Changed.Connect(() => {
    flush()
    change()
  })
  const submitted = input.Submitted.Connect(send)
  const editChanged = edit.Changed.Connect(change)
  const searchChanged = search.Changed.Connect(change)
  // Only the desktop view is released. The server owns the running task.
  function dispose() {
    disposed = true
    revision++
    draftChanged.Disconnect()
    submitted.Disconnect()
    editChanged.Disconnect()
    searchChanged.Disconnect()
    if (scheduled) task.cancel(scheduled)
    if (hideNotice) task.cancel(hideNotice)
  }
  if (state.side?.promoting) open("promote")
  loadModels()
  refresh()

  return { key, main, state, t, input, edit, send, ask, stop, preview, dismiss, open, confirm, onEvent, refresh, sync, flush, dispose,
    forget() { resolvePending(false) },
    search, choose, toggle, loadModels, decide, answerInTab,
    reload() { state.error = ""; state.receipt = ""; loadModels(); refresh(); change() },
    copy(text: string) { system.CopyText(text); notify(t("copied")) },
  }
}
