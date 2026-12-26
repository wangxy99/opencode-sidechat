import plugin from "@opencode/plugin"
import ui from "@opencode/ui"
import { brief, routeKey } from "./core.ts"
import { createThread, historyEntries } from "./thread.ts"
import type { Thread, Threads } from "./thread.ts"
import { historyPanel, panel } from "./panel.ts"
import { resolveLanguage, translator } from "./i18n.ts"

export default plugin.defineWindow((ctx) => {
  const layout = ctx.GetService("Layout")
  const host = ctx.GetService("Sessions")
  const server = ctx.GetService("Server")
  const timeline = ctx.GetService("Timeline")
  const system = ctx.GetService("System")
  const i18n = ctx.GetService("I18n")
  const language = () => resolveLanguage(i18n.Locale())
  const t = translator(language)
  const store = ctx.GetService("Store").Value<Threads>("threads", {})
  const changed = ctx.CreateSignal()
  const threads: Record<string, Thread> = {}
  const hidden = new Set<string>()
  let active: Thread | undefined
  let browsing = false
  let firstOpen = true

  function reconcile() {
    const records = store.Get()
    const owned = new Set<string>()
    for (const record of Object.values(records)) {
      if (record.side) owned.add(record.side.id)
    }
    for (const id of hidden) {
      if (owned.has(id)) continue
      host.SetOwner(id, { hideFromList: false })
      host.SetOwner(id)
      hidden.delete(id)
    }
    for (const id of owned) {
      if (hidden.has(id)) continue
      host.SetOwner(id, { hideFromList: true })
      hidden.add(id)
    }
    for (const key of Object.keys(threads)) threads[key].sync(records[key])
    if (browsing) changed.Fire()
  }
  store.Changed.Connect(reconcile)
  reconcile()

  function release(thread: Thread) {
    if (thread === active || thread.state.action || threads[thread.key] !== thread) return
    delete threads[thread.key]
    thread.dispose()
  }

  function leave() {
    browsing = false
    if (!active) return
    const old = active
    old.flush()
    active = undefined
    release(old)
  }

  function select(main: Session, key = routeKey(main) + "\n" + system.RandomId()) {
    if (active?.key !== key) leave()
    browsing = false
    if (!threads[key]) {
      threads[key] = createThread(ctx, main, store, key, t,
        () => active?.key === key && !browsing,
        () => {
          const thread = threads[key]
          // A submitted request must finish saving its result even if the
          // user closed the panel in the middle of the fork or POST.
          if (thread && thread !== active) release(thread)
          if (browsing || thread === active) changed.Fire()
        })
    }
    active = threads[key]
    return active
  }

  function current(main: Session) {
    return active && routeKey(active.main) === routeKey(main) ? active : select(main)
  }

  function focus(input?: string) {
    const main = host.Routed()
    if (!main) return
    const target = current(main)
    target.refresh()
    task.defer(() => {
      const route = host.Routed()
      if (active !== target || browsing || !route || routeKey(route) !== routeKey(main)) return
      if (!target.state.dialog) target.input.Focus()
      if (input?.trim()) target.ask(input.trim())
    })
  }

  function open(main: Session, key?: string) {
    const route = host.Routed()
    if (!route || routeKey(route) !== routeKey(main)) return
    if (key && !store.Get()[key]) return
    select(main, key)
    changed.Fire()
    focus()
  }

  server.OnEvent("session.", { server: "*" }).Connect(event => {
    for (const thread of Object.values(threads)) thread.onEvent(event)
    if (browsing && event.type.startsWith("session.execution.")) changed.Fire()
  })
  for (const prefix of ["permission.", "form."]) {
    server.OnEvent(prefix, { server: "*" }).Connect(event => {
      for (const thread of Object.values(threads)) thread.onEvent(event)
      if (browsing) changed.Fire()
    })
  }
  ctx.GetService("Models").Changed.Connect(() => active?.loadModels())
  server.Connected.Connect(connected => {
    if (connected) {
      active?.loadModels()
      active?.refresh()
    }
  })
  host.RoutedChanged.Connect(main => {
    if (active && (!main || routeKey(main) !== routeKey(active.main))) leave()
    changed.Fire()
  })
  timeline.Changed.Connect(() => {
    if (active && !active.state.side && !browsing) changed.Fire()
  })
  const titlebar = ctx.AddTitlebarItem({
    id: "open",
    alwaysInTitlebar: true,
    show: () => ({ icon: "speech-bubble", label: t("name"), title: t("name") + " · /sidechat" }),
    run: () => {
      if (!host.Routed()) {
        ctx.GetService("Toast").Info(t("choose"))
        return
      }
      leave()
      layout.TogglePanel("chat")
      changed.Fire()
    },
  })
  const registerCommand = () => ctx.AddCommand({
    id: "ask", title: t("name"), description: t("description"), keywords: "btw sidechat",
    slash: { name: "sidechat", arguments: true }, bind: "mod+shift+j", editable: true, requiresSession: true,
    run: input => {
      leave()
      layout.OpenPanel("chat")
      focus(input)
      changed.Fire()
    },
  })
  let command = registerCommand()
  const chat = ctx.AddPanel({
    id: "chat",
    title: t("name"),
    tabTitle: () => t("name"),
    icon: "speech-bubble",
    launcher: true,
    width: 420,
    onClose: props => {
      if (active?.main.id === props.sessionId) leave()
    },
    onFocus: props => {
      // 2.6.7 can start at the host default despite the panel width hint.
      if (firstOpen && props.placement === "side") {
        firstOpen = false
        if (!props.restored) task.delay(0.1, () => {
          if (layout.PanelState("chat") === "visible" && layout.SideWidth() === 800) layout.ResizeSide(420)
        })
      }
      focus()
    },
    render: (view, props) => {
      const main = host.Routed()
      if (!main || main.id !== props.sessionId) return ui.text(t("choose"), { pad: 16 })
      const thread = current(main)
      const version = `${language()}:${changed.Version()}:${thread.key}:${thread.input.Version()}:${thread.edit.Version()}`
      return view.Memo("sidechat:" + routeKey(main), version, () => {
        const fresh = () => open(main)
        if (browsing) {
          const rows = historyEntries(store.Get(), routeKey(main)).map(([key, record]) => {
            const { side, draft } = record
            const info = side && host.Get(side.id, main.serverId)
            const title = side?.title || info?.title?.replace(/^(侧聊|側聊|Sidechat) · /, "") || brief(draft, 48) || t("older")
            const status = info?.status === "waiting-permission" ? t("approval") :
              info?.status === "waiting-question" ? t("answerInTab") :
              side?.promoting ? t("pendingPromotion") : side?.transfer ? t("pendingMerge") :
              side?.pending ? t("pendingQuestion") : info?.busy || threads[key]?.state.running ? t("busy") :
                draft ? t("draft") : side?.merged.length ? t("merged") : ""
            const updated = record.updated || info?.updated
            return { key, title, status, time: updated ? i18n.Date(updated, "monthDayTime") : "" }
          })
          return historyPanel(view, t, rows, key => open(main, key), fresh, () => {
            browsing = false
            changed.Fire()
            focus()
          })
        }
        const side = thread.state.side
        const last = !side && timeline.Turns(main.id).reverse().find(t => t.role === "user" && t.text.trim())
        const origin = side?.origin || (last ? { id: last.messageId, text: brief(last.text), busy: main.busy } : undefined)
        return panel(view, thread, {
          origin, title: main.title, fresh,
          history: () => {
            thread.flush()
            browsing = true
            changed.Fire()
          },
          jump: () => {
            if (origin && active === thread && !timeline.ScrollToMessage(main.id, origin.id, { highlight: true })) {
              ctx.GetService("Toast").Info(t("notFound"))
            }
          },
        })
      })
    },
  })
  ctx.GetService("App").LocaleChanged.Connect(() => {
    changed.Fire()
    chat.Refresh()
    titlebar.Refresh()
    command.Withdraw()
    command = registerCommand()
  })
})
