import { createMemo } from "solid-js"
import type { ExecutionSourceSelection } from "@omnixa/client/promise"
import { useLocal } from "../context/local"
import { DialogSelect } from "../ui/dialog-select"
import { useDialog } from "../ui/dialog"

export function DialogExecutionSource() {
  const local = useLocal()
  const dialog = useDialog()

  const options = createMemo(() => {
    const entries = local.executionSource.list()
    const list: { value: ExecutionSourceSelection; title: string; description: string; category?: string }[] = []

    for (const entry of entries) {
      const status = !entry.enabled
        ? "disabled"
        : entry.availability.status === "ready"
          ? (entry.cliVersion ?? entry.sdkVersion ?? "ready")
          : entry.availability.reason

      if (entry.snapshots) {
        for (const snapshot of entry.snapshots) {
          const instance = entry.instances.find((item) => item.id === snapshot.instanceID)
          if (!instance?.available || !entry.enabled || entry.availability.status !== "ready") continue
          if (snapshot.status !== "ready" && (snapshot.status !== "stale" || snapshot.succeededAt === undefined))
            continue
          const value = { source: entry.id, contributionID: entry.contributionID, connection: instance.connection }
          const category = `${entry.name} · ${instance.label}`
          list.push({ value, title: `Follow ${entry.name} default`, description: snapshot.status, category })
          for (const model of snapshot.models) {
            if (model.id === "default") continue
            list.push({
              value: { ...value, model: model.id, modelProvider: model.modelProvider },
              title: model.name,
              description: [model.modelProvider, model.id, snapshot.status === "stale" ? "stale" : undefined]
                .filter(Boolean)
                .join(" · "),
              category,
            })
          }
        }
        continue
      }
      if (entry.id === "builtin" || entry.models.length === 0) {
        list.push({
          value: { source: entry.id, contributionID: entry.contributionID },
          title: entry.name,
          description: status,
          category: entry.kind === "builtin" ? "Built-in" : "External Agents",
        })
        continue
      }

      for (const model of entry.models) {
        list.push({
          value: {
            source: entry.id,
            contributionID: entry.contributionID,
            model: model.id,
            ...(model.modelProvider ? { modelProvider: model.modelProvider } : {}),
            ...(entry.instances[0] ? { connection: entry.instances[0].connection } : {}),
          },
          title: `${entry.name} · ${model.name}`,
          description: status,
          category: "External Agents",
        })
      }
    }

    return list
  })

  const current = createMemo(() => local.executionSource.current() ?? { source: "builtin" })

  return (
    <DialogSelect
      title="Select execution source"
      current={current()}
      options={options()}
      onSelect={(option) => {
        local.executionSource.select(option.value)
        dialog.clear()
      }}
    />
  )
}
