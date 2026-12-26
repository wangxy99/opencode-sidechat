import ui from "@opencode/ui"
import { modelRef, sameModel, switchModel } from "./core.ts"
import type { Line, Origin, Scope } from "./core.ts"
import type { Thread } from "./thread.ts"

import type { Translate } from "./i18n.ts"
const scopes: Scope[] = ["answer", "pair", "all", "summary"]

function hint(text: string) {
  return ui.text(text, { size: 12, color: "text-weak", wrap: true })
}

type HistoryRow = { key: string; title: string; status: string; time: string }
type Navigation = { origin?: Origin; title: string; fresh(): void; history(): void; jump(): void }

export function historyPanel(view: View, t: Translate, rows: HistoryRow[], resume: (key: string) => void,
  fresh: () => void, back: () => void) {
  return ui.col({ key: "history", w: "full", h: "full", pad: 12, gap: 10 }, [
    ui.row({ w: "full", align: "center", gap: 6 }, [
      ui.iconButton({ icon: "arrow-left", label: t("backChat"), variant: "ghost", size: "small", onPress: view.Handler(back) }),
      ui.text(t("historyTitle"), { size: 15, weight: "semibold", color: "text-strong", grow: 1 }),
      ui.button({ icon: "plus", text: t("fresh"), size: "small", variant: "ghost", onPress: view.Handler(fresh) }),
    ]),
    ui.divider(),
    ui.col({ grow: 1, scrollY: true, minH: 0, w: "full", gap: 4 }, [
      !rows.length && hint(t("emptyHistory")),
      ...rows.map(row => ui.row({
        key: row.key, role: "button", label: t("resume") + row.title, cursor: "pointer",
        w: "full", align: "center", gap: 8, pad: 10, radius: 10, hover: "surface-2",
        onPress: view.Handler(() => resume(row.key)),
      }, [
        ui.col({ grow: 1, shrink: true, minW: 0, gap: 5 }, [
          ui.text(row.title, { size: 14, color: "text-strong", wrap: true, maxLines: 2 }),
          !!(row.status || row.time) && hint([row.status, row.time].filter(Boolean).join(" · ")),
        ]),
        ui.icon("chevron-right", { size: 14, color: "text-weak" }),
      ])),
    ]),
  ])
}

function selectors(view: View, thread: Thread) {
  const { t, state, toggle, choose, search } = thread
  const { choice, models, picker, side } = state
  const { agent, model } = choice
  const selected = models.find(m => sameModel(m, model))
  const disabled = !!(state.action || side?.pending || side?.transfer || side?.promoting)
  const label = (value: string) => value.charAt(0).toUpperCase() + value.slice(1)
  const modelName = selected ? `${selected.provider} / ${selected.name}` :
    model ? `${model.providerID} / ${model.id}` : t("model")
  function trigger(kind: "mode" | "model" | "effort", text: string) {
    const wide = kind === "model"
    return ui.row({
      key: kind, role: "button", label: `${t(kind)}: ${text}`, help: `${t(kind)}: ${text}`,
      cursor: disabled ? "default" : "pointer", px: 4, py: 5, gap: 3, align: "center", radius: 6,
      ...(wide ? { grow: 1, minW: 0, shrink: true } :
        { w: kind === "mode" ? 58 : Math.min(98, Math.max(62, text.length * 8 + 25)) }),
      opacity: disabled ? 0.55 : 1,
      fill: picker === kind ? "surface-2" : undefined, hover: "surface-2",
      onPress: disabled ? undefined : view.Handler(() => toggle(kind)),
    }, [
      ui.text(text, { truncate: true, minW: 0, shrink: true, size: 12, color: "text-base" }),
      ui.icon(picker === kind ? "close-small" : "chevron-down", { size: 12, color: "text-weak" }),
    ])
  }
  function option(text: string, active: boolean, run: () => void, key = text) {
    return ui.row({ key, role: "button", label: text, w: "full", py: 7, px: 8, gap: 6,
      hover: "surface-1", cursor: "pointer", align: "center", radius: 6, onPress: view.Handler(run) }, [
      ui.text(text, { size: 13, grow: 1, minW: 0, shrink: true, wrap: true, color: active ? "text-strong" : "text-base" }),
      active && ui.icon("check", { size: 14, color: "text-strong" }),
    ])
  }
  const query = search.Text().trim().toLowerCase()
  const matches = picker === "model" ? models.filter(m =>
    `${m.provider} ${m.providerID} ${m.name} ${m.id}`.toLowerCase().includes(query)) : []
  return {
    menu: !!picker && !disabled && ui.col({ key: "pick-" + picker, w: "full", pad: 6, gap: 4, radius: 12,
      fill: "surface-2", border: "border-base" }, [
      picker === "mode" && option("Plan", agent === "plan", () => choose({ agent: "plan", model })),
      picker === "mode" && option("Build", agent === "build", () => choose({ agent: "build", model })),
      picker === "model" && ui.field({ editor: search, placeholder: t("search"), w: "full" }),
      picker === "model" && !!state.catalogError && hint(state.catalogError),
      picker === "model" && !matches.length && !state.catalogError && hint(t("noMatches")),
      picker === "model" && !!matches.length && ui.col({
        key: "results-" + query, scrollY: true, w: "full", h: Math.min(200, matches.length * 36),
      }, matches.map(m => option(`${m.provider} / ${m.name}`, sameModel(m, model),
        () => choose({ agent, model: switchModel(m, model) }), `${m.providerID}:${m.id}`))),
      picker === "effort" && !!model && ui.col({ maxH: 228, scrollY: true, w: "full" },
        ["", ...(selected?.variants || [])].map(v => option(v ? label(v) : t("default"), (model.variant || "") === v,
          () => choose({ agent, model: modelRef(model, v) })))),
    ]),
    mode: trigger("mode", label(agent)),
    model: trigger("model", modelName),
    effort: !!(selected?.variants.length || model?.variant) &&
      trigger("effort", model?.variant ? label(model.variant) : t("default")),
  }
}

export function panel(view: View, thread: Thread, nav: Navigation) {
  const { main, state, input, edit, t } = thread
  const { side, lines, running, action, dialog } = state
  const pending = side?.transfer || side?.pending
  const { approval } = state
  const locked = !!action || running || !state.ready || !!pending || !!side?.promoting || !!approval || state.question
  function button(text: string, run: () => void, disabled = false, variant: ButtonVariant = "ghost") {
    return ui.button({ text, size: "small", variant, disabled, onPress: view.Handler(run) })
  }
  function icon(name: IconName, label: string, run: () => void, disabled = false) {
    return ui.iconButton({ icon: name, label, help: label, variant: "ghost", size: "small", disabled, onPress: view.Handler(run) })
  }
  function message(line: Line) {
    if (line.role === "user") {
      return ui.col({ key: line.id, radius: 12, fill: "surface-2", pad: 12, w: "full" }, [
        ui.text(line.text, { size: 14, lineHeight: 21, color: "text-strong", selectable: true, wrap: true }),
      ])
    }
    const merged = side?.merged.includes(line.id)
    return ui.col({ key: line.id, w: "full", gap: 6 }, [
      ui.markdown({ source: line.text, streaming: !line.done && running, selectable: true, w: "full" }),
      ui.row({ gap: 4, align: "center", wrap: true }, [
        line.done && button(t(merged ? "merged" : "merge"), () => thread.preview(line.id, "answer"), locked || !!merged, "outline"),
        line.done && merged && button(t("more"), () => thread.preview(line.id, "all"), locked),
        icon("copy", t("copy"), () => thread.copy(line.text)),
      ]),
    ])
  }
  const error = state.error && ui.col({ px: 12, py: 8, gap: 6, fill: "surface-2", radius: 8 }, [
    ui.text(state.error, { wrap: true, selectable: true, size: 13, maxLines: 5 }),
    !dialog && side && ui.row({ gap: 4, wrap: true }, [
      button(t("reload"), thread.reload, !!action),
      button(t("detach") + "…", () => thread.open("detach"), !!action),
    ]),
  ])

  if (dialog?.type === "retry" && side && pending) {
    const merge = !!side.transfer
    const conflict = state.receipt === "conflict"
    const missing = state.receipt === "missing"
    const title = t(merge ? "verifyMerge" : "verifyQuestion")
    return ui.col({ key: "receipt", w: "full", h: "full", pad: 16, gap: 12 }, [
      ui.text(title, { size: 16, weight: "semibold", color: "text-strong" }),
      hint(t("target") + (merge ? main.title || main.id : t("thisChat"))),
      hint(t(conflict ? "conflict" : missing ? "missing" : state.error ? "offline" : "verifying")),
      ui.col({ grow: 1, scrollY: true, minH: 0, pad: 12, fill: "surface-2", radius: 8, w: "full" }, [
        ui.text(pending.text, { size: 14, lineHeight: 21, wrap: true, selectable: true }),
      ]),
      !!error && error,
      ui.row({ gap: 6, justify: "end", wrap: true }, [
        button(t("back"), thread.dismiss, !!action),
        !conflict && button(t("recheck"), thread.reload, !!action),
        (conflict || missing) && button(t(conflict ? "acknowledge" : "discard"), thread.forget, !!action || running),
        missing && button(t(merge ? "retryMerge" : "retryQuestion"), thread.confirm, !!action || running, "contrast"),
      ]),
    ])
  }

  if (dialog && dialog.type !== "retry" && side) {
    const merging = dialog.type === "merge"
    const naming = dialog.type === "promote"
    const detach = dialog.type === "detach"
    const duplicate = merging && side.merged.includes(dialog.key)
    const title = t(dialog.type)
    return ui.col({ key: "dialog-" + dialog.type, w: "full", h: "full", pad: 16, gap: 12 }, [
      ui.text(title, { size: 16, weight: "semibold", color: "text-strong" }),
      merging && ui.col({ gap: 8 }, [
        ui.text(t("target") + (main.title || main.id), { size: 13, maxLines: 2, wrap: true }),
        ui.row({ gap: 4, wrap: true }, scopes.map(scope =>
          button(t(scope), () => thread.preview(dialog.answer, scope), !!action, scope === dialog.scope ? "contrast" : "ghost"))),
        hint(t("editHint")),
      ]),
      naming && hint(t("promoteHint")),
      detach && hint(t("detachHint")),
      dialog.type === "archive" && hint(t("archiveHint")),
      (merging || naming) && ui.field({
        key: dialog.type, editor: edit, multiline: merging, w: "full", disabled: !!action,
        placeholder: t(merging ? "mergeField" : "titleField"), grow: merging ? 1 : 0, minH: merging ? 80 : 36,
      }),
      !merging && ui.spacer({ grow: 1 }),
      !!error && error,
      merging && hint(t(duplicate ? "duplicate" : "queue")),
      ui.row({ gap: 8, justify: "end", align: "center", wrap: true }, [
        !!action && hint(t(action) + "…"),
        button(t("cancel"), thread.dismiss, !!action),
        button(merging ? t("confirmMerge") : title, thread.confirm,
          !!action || !!duplicate || (!detach && running) || ((merging || naming) && !edit.Text().trim()), "contrast"),
      ]),
    ])
  }

  const from = t(side ? (nav.origin?.busy ? "during" : "forked") : "from")
  const controls = selectors(view, thread)
  return ui.col({ key: "chat-" + thread.key, w: "full", h: "full", px: 12, pb: 12, gap: 8 }, [
    ui.row({ w: "full", gap: 4, align: "center", pt: 6 }, [
      ui.icon("branch", { size: 15, color: "text-weak" }),
      ui.text(`${from} · ${nav.title || t("main")}`, { size: 12, color: "text-weak", grow: 1, shrink: true, truncate: true }),
      ui.button({ icon: "clock", text: t("history"), variant: "ghost", size: "small", onPress: view.Handler(nav.history) }),
      icon("plus", t("fresh"), nav.fresh),
    ]),
    !!nav.origin && ui.row({
      role: "button", label: t("jump"), cursor: "pointer", align: "center", w: "full",
      gap: 8, px: 10, py: 8, radius: 8, fill: "surface-1", hover: "surface-2", onPress: view.Handler(nav.jump),
    }, [
      ui.text(nav.origin.text, { size: 13, color: "text-base", lineHeight: 19, grow: 1, shrink: true, wrap: true, maxLines: 2 }),
      ui.icon("arrow-up-right", { size: 14, color: "text-weak" }),
    ]),
    ui.divider(),
    ui.col({ key: "conversation-" + thread.key, w: "full", grow: 1, minH: 0, scrollY: true,
      stickBottom: true, gap: 16, py: 8, px: 4 }, [
      !lines.length && state.ready && !pending && ui.col({ w: "full", gap: 10, pt: 28, px: 8 }, [
        ui.icon("speech-bubble", { size: 22, color: "text-weak" }),
        ui.text(t("welcome"), { size: 16, weight: "semibold", color: "text-strong" }),
        ui.text(t("intro"),
          { size: 13, lineHeight: 21, wrap: true, color: "text-weak" }),
      ]),
      ...lines.map(message),
      !state.ready && !state.error && hint(t("restoring")),
      !!pending && !action && !state.error && hint(t(!state.receipt ? "checking" :
        state.receipt === "conflict" ? "otherVersion" : "review")),
      !approval && !state.question && !!(action || running || state.status) &&
        hint(action ? t(action) + "…" : running ? t("generating") : state.status),
    ]),
    !!error && error,
    !!state.notice && hint(state.notice),
    !!pending && !action && button(t(side?.transfer ? "verifyMerge" : "verifyQuestion"), () => thread.open("retry"), false, "outline"),
    !!side?.promoting && button(t("finishPromotion"), () => thread.open("promote"), !!action, "outline"),
    !!approval && ui.col({ key: approval.id, fill: "surface-2", radius: 10, w: "full", pad: 10, gap: 6 }, [
      ui.text(`${t("approval")} · ${approval.action}`, { weight: "semibold", size: 14, wrap: true }),
      ui.col({ w: "full", maxH: 140, scrollY: true }, [
        ui.text([approval.message, ...approval.resources].filter(Boolean).join("\n"),
          { wrap: true, size: 13, selectable: true }),
      ]),
      ui.row({ gap: 6, justify: "end" }, [
        button(t("reject"), () => thread.decide(approval, "reject"), !!action, "outline"),
        button(t("allowOnce"), () => thread.decide(approval, "once"), !!action, "contrast"),
      ]),
    ]),
    state.question && button(t("answerInTab"), thread.answerInTab, !!action, "outline"),
    !!side && ui.row({ w: "full", align: "center", gap: 4 }, [
      !!side.first && !side.promoting && !side.pending && button(t("promote"), () => thread.open("promote"), locked, "outline"),
      ui.spacer({ grow: 1 }),
      icon("refresh", t("refresh"), thread.reload, !!action),
      icon("trash", t("archive"), () => thread.open("archive"), locked),
    ]),
    controls.menu,
    (state.choice.agent === "build" || (running && state.runningAgent === "build")) && hint(t("shared")),
    running && hint(t("nextTurn")),
    ui.col({ w: "full", border: "border-base", radius: 14, pad: 10, gap: 6, fill: "surface-1" }, [
      ui.field({ key: "input-" + thread.key, editor: input, placeholder: t("placeholder"), variant: "bare",
        multiline: true, w: "full", minH: 56, maxH: 136, disabled: !!side?.promoting }),
      ui.row({ w: "full", align: "center", gap: 3 }, [
        controls.mode, controls.model, controls.effort,
        running ? button(t("stop"), thread.stop, !!action, "outline")
          : button(t("send"), thread.send, locked || !input.Text().trim(), "contrast"),
      ]),
    ]),
  ])
}
