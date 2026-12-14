import { Watcher } from "@omnixa/core/filesystem/watcher"
import { offlineModels } from "./models"

// Real Locations that need neither model refreshes nor filesystem events.
export const isolatedLocation = [offlineModels, Watcher.node.replace(Watcher.configured({ enabled: false }))] as const
