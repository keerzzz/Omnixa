# V2 Session Contract

Status: **Current semantic overview.** Protocol owns public operations, Schema owns public shapes and durable events, and Core owns execution and persistence behavior.

## Prompt Admission Precedes Execution

`Session.prompt(...)` publishes one durable `session.inbox.enqueued` fact whose projection inserts one `session_inbox` row before advisory execution begins. An inbox item remains outside model-visible Session History until delivery. The `session.inbox.delivered` projection consumes the row and inserts a visible user or synthetic message atomically; compaction and move control items are consumed without becoming transcript messages.

Reusing a Session ID adopts the existing Session. Reusing a pending or delivered user or synthetic inbox item ID is idempotent when Session and type match. The first admission wins, and retried payload, metadata, and delivery are ignored. After delivery, retry reconciliation uses the projected message and does not require enqueue history. Cross-Session and cross-type reuse fail. Compaction and move controls retain operation-specific conflict behavior.

Cancelling an ordinary user input records its ID and owning Session as a durable terminal fact in the same transaction that removes its unconsumed inbox row. Its ID cannot be admitted, prepared, or woken again, including after restart, compaction, revert, or disabling full event retention. Prompt retries return a cancellation conflict. Cancelling an already delivered input returns a delivered conflict, while repeated cancellation is idempotent at the HTTP boundary. Task and consultation lifecycle rules remain with their existing owners.

`resume` controls scheduling, not durability:

- Omitted or `true` records the input, then schedules `SessionExecution.wake(sessionID)`.
- `false` records the input without scheduling execution.

Delivery is explicit:

- `steer` is the default. Steers deliver in enqueue order at the next Safe Step Boundary. Delivery stops before a compaction or move control item.
- `queue` remains pending while the Session can continue. At an idle boundary, steers still take priority; otherwise one queued item delivers, followed by any steers that arrived during delivery. The runner then reevaluates continuation before another queued item.

Promoting new user input resets the selected agent's step allowance. A batch of steers resets it once.

Manual compaction and Session movement use the same inbox as control items. Each request has its own inbox identity and delivery mode. A control item forms a delivery boundary so later steers do not cross it.

## Session Operations Own Admission Policy

Core's ID-addressed Session facade delegates prompt, synthetic, compaction, pending-input, shell, revert, execution controls, renaming, agent/model selection, viewed acknowledgements, and message lookup/editing to the ID-bound Session values in `session/session.ts`. Those operations own request idempotency, admission ordering, wake policy, and per-Session state-change rules. The facade supplies lazy Location services; the lower operations do not depend on `LocationServiceMap` or call back into the facade. Collection operations and host-infrastructure routing remain in the facade. Project resolution persists the owning Project; Session does not repeat that write.

The host acquires `Session.make` once within its host `Scope`, then selects ID-bound values through `forSession`. The factory captures that Scope for shell completion recording; it must outlive individual callers. The existing facade remains the Effect service; the lower factory does not introduce a second service or a Layer per Session ID.

```ts
Effect.gen(function* () {
  const sessions = yield* Session.make((ref) => locations.get(ref))
  const session = sessions.forSession(sessionID)
  yield* session.prompt({ text: "Inspect the failing tests", resume: false })
})
```

References share operation implementations, host services, and the existing execution coordinator. A Session value retains its ID, not a cached projection or permanently selected runner. Obtaining or discarding a value does not start or interrupt execution. Admission stays independently callable while execution is active.

User shell commands start immediately as background work without waiting for model execution or other user shells. They do not suppress prompt wakeups. The shell operation forks completion recording into the captured host Scope with `startImmediately: true` and joins that fiber, so caller cancellation does not cancel recording; closing the host Scope does. Shell started and ended events retain output in one shell entry. Completion and startup-failure notifications are admitted as synthetic input with `resume: false`, without waking execution. Shell services are resolved at startup, while Session events remain outside that Location context so movement does not pin them to the old Location.

Location services are acquired only when an operation needs them. In particular, retry reconciliation happens before prompt preparation, so an already-admitted input skips hooks and attachment resolution. Execution continues to resolve placement independently at drain start and after movement.

`servicesFor` selects instance services from the saved placement. Each instance constructs `SessionPrompt.Service`, whose `prepare` method turns submitted input into a user inbox item without admitting it, committing a revert, or waking execution. It captures FSUtil, PluginSupervisor, PluginHooks, Image, and Skill; readiness is checked before hooks on every call. Prompt keeps early retry reconciliation outside preparation and invokes preparation interruptibly in the current instance. Lower Session does not depend directly on Database or FSUtil; its Location requirements are SessionPrompt, SessionRevert, Shell, and the PluginSupervisor still used by manual shell startup.

Each instance constructs its `SessionRevert.Service` through `SessionRevert.make`, capturing Database, Bus, PluginSupervisor, and Snapshot. Stage and clear check plugin readiness on each invocation and require no service provisioning inside their implementations. Session methods select the current instance for each operation, so an ID-bound Session does not retain a previous instance's snapshots after movement. Commit uses only the host's captured Bus and does not acquire an instance.

`SessionInbox.Service` is host-scoped. Its node depends on Database and Bus, and its layer uses `SessionInbox.make` to capture those services and construct admission and pending-input commands that take only domain inputs. Its `list` method supplies the normal pending-input read without exposing Database to Session. `Session.make` and the facade's move admission consume the registered service rather than constructing separate command objects. The service is not Session-ID scoped and does not own execution. Its commands retain the existing shared inbox serialization lock. Standalone query helpers, transaction-facing projectors, and runner delivery retain their explicit database/Bus inputs. The layer compiler is unchanged.

Inbox commands own identity and type checks and return typed `SessionInbox.LifecycleConflict` errors. Session operations translate these into their public operation-specific errors and decide whether to wake execution. The Bus/projector boundary still uses defects to abort invalid projections; Inbox translates only lifecycle conflicts, not unrelated defects. Pending-input mutation does not schedule execution itself: steering wakes after a successful mutation, while queueing and cancellation do not.

## Model Selection And Delivery

An ordinary prompt carries its observed selection with the input. Admission reconciles the input ID before resolving a new source. Core captures the effective connection, checks the observed revisions, and admits the selection, content and any attached editor context together. Retrying a lost response reuses the input ID. An existing admission wins even if the selected account has since become unavailable.

A Session can bind one connection per provider. An explicit binding applies to future work unless the caller explicitly targets eligible current work with its observed anchor. The first Step uses the admitted selection. Changes accepted during execution take effect at a permitted Step boundary. Retries and overflow rebuilds of a Step retain its source. The result anchor and the actual Physical Attempts record which input and account produced the answer.

Delivery groups only compatible steers. An incompatible input retains its position until a separate result can begin. Recovery of older pending inputs requires evidence of their original source. An unprovable or stale source leaves the input pending for review or withdrawal. A later default does not establish that evidence.

Manual compaction operates on the adopted work or the idle Session selection. A composer draft stays local. An independently configured summary model resolves its own source. Native compaction and opaque continuation data require compatible provenance. See [provider connections](./provider-connections.md) for source identity and replay.

## Execution Is Process-Local

`SessionExecution` is process-global and keyed only by Session ID. At drain start it loads the Session, enters its Location through `LocationServiceMap`, and invokes the Location-scoped runner. The runner, model resolution, tools, permissions, plugins, and filesystem remain Location-scoped.

`SessionRunCoordinator` provides the local ownership rules:

- Explicit resumes join the active execution for the same Session.
- Repeated wakes coalesce into one follow-up drain.
- Different Sessions run concurrently.
- Interruption stops locally owned execution without deleting pending input.

The public interrupt operation verifies that the durable Session exists. An unknown Session fails with `SessionNotFoundError`; a known Session that is idle, settled, or not locally owned is a no-op.

`sessions.active()` snapshots busy periods currently owned by this process. Durable execution events and claims are historical and recovery records, not proof that this process is still live.

Execution commits a write-ahead claim when a process-local busy period starts. Success, failure, and user interruption release the claim; shutdown interruption and unclean process death preserve it. On startup, managed Node and fetch runtimes resume claimed top-level Sessions, append a durable continuation instruction, and count recovery attempts. Recovery is bounded per claimed execution but does not guarantee exactly-once provider requests or tool effects.

## One Step May Have Several Physical Attempts

Before each Step, the runner reloads Session History, resolves the selected agent and model, prepares instructions, and materializes tools. Most Steps make one Physical Attempt. Generic retry, continuation-state rejection, incomplete-stream continuation, or overflow-triggered compaction may make another attempt without promoting input again.

Each complete local tool call is durable before side effects begin. Local calls start eagerly and may run concurrently, but terminal outcome publication remains serialized. Every local and hosted call reaches durable success or failure before the Step publishes its single terminal ended or failed event.

Tool calls belong to their assistant message. A tool-call `id` is unique only within that Step, so durable tool events also carry `assistantMessageID`.

At drain start, orphan reconciliation fails tool calls still projected as streaming or running from an earlier process before further model work. It preserves the original assistant attribution and never directly replays ambiguous side effects.

After a local outcome, continuation reloads projected history and begins a new Step. The runner never delegates orchestration to an in-memory tool loop.

## Retry Is Narrow And Observable

Generic scheduled retry covers rate-limit and provider-internal failures, transport failures that are unsent or have unknown delivery, and provider output classified as an incomplete stream. The initial request plus at most four retries use jittered exponential backoff, increased when the provider supplies a longer retry delay.

Before durable output, generic retries retain the logical step number and assistant message ID and do not consume another agent-step allowance. An incomplete stream after durable output instead preserves the failed partial assistant, adds a synthetic continuation instruction, and continues with a new assistant message ID under the same retry budget. Provider continuation rejection permits one immediate full-context rebuild without a scheduled-retry event. `session.retry.scheduled` records generic backoff; later activity or a terminal execution event clears projected retry state.

A normalized content-filter finish fails the Step. Any partial streamed content remains visible.

## Input Results Stay Session-Owned

`session.step.ended` optionally records `needsContinuation`, the runner's actual decision after provider and tool settlement, including the configured agent step limit. The Assistant projection preserves that fact. Historical events and messages without it remain decodable; consumers must not infer the decision from a provider finish reason.

`SessionInputResult.read` resolves a specific user or synthetic input ID from the authoritative inbox and ordered Session messages in one database snapshot. It reports pending or processing until the first successful Assistant that explicitly ends continuation, or a failed/interrupted Idle marker. A shutdown does not create an Idle marker and leaves the input unresolved. Queued inputs can have distinct results within one busy period; steering inputs can share the same result. Earlier successful results survive later failures and do not depend on a bounded last-message window.

Historical completed Assistants missing the decision return `unverified`, as does an otherwise successful Idle without an attributable Assistant result. This query does not create a new execution identity, result table, model loop, or Delivery projection. Delegation consumers keep full prompts and result text in Session, and use their own durable receipt events for bounded summaries.

A personal notebook question and a Studio generation each reserve a separate Session and user input ID, even when the prompt and selected passages are identical. Repeating the same intent returns its binding; reusing its ID for a different kind, format, prompt, or selection conflicts. The notebook owns the prompt and immutable passage references. The Session inbox contains a neutral user message. Only the bound input is promoted; unrelated steers do not join it. Cancelling it before delivery revokes the execution grant in the same transaction.

The notebook Step uses the explicitly selected local model route, without ordinary history, tools, auxiliary calls, or fallback. The HTTP send verifies the pinned destination and reads the still-available passages by their full anchors before forwarding them. The supported tasks are a question, a briefing, a flashcard set, and a text-only audio overview script. Each sends only its question or optional focus and the selected passages under fixed task-specific instructions. A pending, shared, partial, interrupted, or unverified result cannot be saved as a completed Studio artifact.

A completed Studio generation is a preview in the notebook's research history. Only explicit save creates a Studio artifact. Concurrent saves of the same run and title return the same artifact; another title conflicts without renaming or duplicating it. New artifact citations store passage anchors, not copies of source excerpts. Opening an artifact reads its saved text and resolves citations against current source visibility. Removing a source prevents future sends and hides its excerpt; it does not erase existing answers, saved Studio work, or independently saved knowledge entries.

For flashcards the model returns a JSON array of question (`front`), answer (`back`), and a one-based `passage` position in the actual request. The notebook accepts a nonempty set only if every card has both faces and a valid position. A malformed, empty, or unbound set is a failed notebook preview, even if the Session finished streaming; it exposes no result or citations and cannot be saved. There is no second model call to repair the output.

The notebook binds each accepted card to its original `segmentID` before exposing `cards`. `resultText` and saved `content` are readable question/answer text; explicit knowledge promotion uses the same text. A saved set stores both faces and segment IDs, not source excerpts. Revealing an answer, changing cards, reopening the set, or opening an available citation does not run the model. Citation anchors identify the supplied evidence; checking the truth of a generated answer against that evidence is a separate quality review.

An audio overview is an ordered **text script**, not an audio asset. Each model line supplies speaker `A` or `B`, nonblank spoken `text`, and a one-based `passage` in the selected material. A new source-bound script is complete only if every line binds to a selected segment. Empty, malformed, unbound, or truncated scripts have no usable preview and cannot be saved. Neither generation nor reading the transcript synthesizes speech or exposes a player.

The notebook returns `scriptLines` with stable segment IDs and readable speaker-labelled `resultText` or `content`. Run and artifact citations cover only the passages actually cited. Saving, reopening, and explicit KB promotion preserve the dialogue order. Source revision does not retarget old lines; source deletion hides the excerpt, not the saved script. Existing unbound text results remain readable without being granted a model route or invented line-specific anchors.

Each Workflow run admitted by a foreground Task durably owns its complete frozen SnapshotV2, published step inputs, immutable parent Task id/revision and actual Tool source, committed with its steps before workers wake. Children inherit the parent mode and consume the run's frozen Agent/executor, tool bindings and Skill bodies; permission evaluation uses that frozen Agent and the existing ProductModePolicy. Exact request retries reuse the stored run and Task binding before asset freezing or Task creation; retry lineage retains the original definition and inputs. Legacy Custom runs without stored run bindings use their matching Session snapshot. Unresolved provider work retains the existing recovery policy.

## Sources of an ordinary personal assistant answer

A native `kb_read` with a one-based `line` returns only that line to the model. In an assistant Session, reads of personal (global) KB entries can record a private receipt keyed by Session, producing message and tool call. The receipt holds the KB identity, position and hashes, not a title or excerpt. Notebook lineage additionally requires an explicit artifact promotion, the same rendered body and a saved card or script-line segment anchor. A whole-artifact selection alone does not identify the origin of a sentence.

`session.answerSource` lists source kinds for one quoted plain-text block of a single completed user input. The Server checks the native tool result, input ownership, message order and literal quote boundary: a complete answer line, a block quotation or quotation marks. A substring, historical copy, title, or wiki link does not confer access. Opening a kind rechecks the original identity. A KB rename survives, an edited body is reported as changed, and a deleted notebook source cannot be reopened by reimporting its title. Opening a source returns just the requested line or segment with `Cache-Control: no-store`; it makes no model request. Deleting a source leaves the answer and explicitly saved KB entry in place.

Multiple distinct quoted lines in one text block share one source chooser, ordered by the first literal quotation in the answer, not by tool execution order. Opening the chooser for several quotes needs no source request; selecting a quote lists only its own source kinds. The client never sends the display quote as authority. Repeated reads of one unchanged line do not create extra choices. If distinct KB entries, lines or body snapshots in the same input produced indistinguishable quoted text after trimming surrounding whitespace, the Server cannot attribute that quote and returns `unavailable` for both listing and opening. Reads from earlier inputs do not cause ambiguity. Changing the selection cancels the previous passage request.

## Agent Origin And Mode Selection

Core Agent owns the source policy through `ordinaryModes(info)` and `assertOrdinaryMode(info, mode)`. The Location catalog remains complete. Public reads project the allowed ordinary modes alongside each definition; clients filter that catalog for their actual Session or Draft mode. `Agent.Info.mode` describes the primary/subagent role, while ProductMode describes the workspace mode.

Built-in registrations explicitly carry `originKind="builtin"`. New Config, file and extension definitions carry `originKind="user"`; Config overrides retain the original registration source across removal and reconstruction. User definitions enter ordinary lists and direct selection only in Custom. A Custom Session adopts asset references into its frozen Composition before execution; saved definitions and the Session's adopted members remain separate states.

Ordinary root selection, agent switching, prompt context and Task/Subagent target selection use that Core rule. A Work workflow explicitly admitted from a published definition executes its stored frozen user agents, including child inputs, subsequent Steps and owner recovery. This execution path keeps Work mode and the existing permission ceiling; it does not expose those agents in Work's ordinary catalog.

## Instructions Are Value Deltas

Instruction sync persists content-addressed values and may freeze rendered chronological prose. `session.instructions.updated { delta, text? }` maps each changed source key to a SHA-256 content hash, with the literal `"removed"` for observed absence. Canonical JSON bodies live once in the machine-local `instruction_blob` store. The projected `instruction_state` row supplies current and epoch-initial values during normal boundary processing. The runner explicitly combines built-ins, ambient discovery, selected-agent skill guidance, references, MCP guidance, and API-managed instruction entries. There is no instruction registry.

Before each Physical Attempt that reaches model execution, the runner reads every source concurrently exactly once, hashes encoded values, and admits one delta atomically with its new blobs before input delivery. The initial delta must be complete; it carries no update text. An unavailable source blocks only that initial delta and otherwise silently retains the stored value. Request assembly renders the epoch baseline from stored values. Later changes render once at admission, freeze optional `text` in the durable event, and project that text as a chronological System message; clients display changed keys rather than privileged prose.

Model-facing skill guidance requires both a captured skill loader and permitted skills. Losing the loader removes its guidance at the next instruction boundary. A hook that renames or removes the loader for one request changes only that request, not instruction history or explicit user activation.

An instruction epoch spans completed compactions. `session.compaction.ended` moves the epoch start to its exact sequence, making current values initial, without reading sources or authoring an instruction event. Session movement retains state so destination changes become chronological updates; committed revert clears state so the next boundary establishes a fresh baseline. A fork copies messages only through its selected boundary but adopts the parent's newest instruction values as its baseline. Model selection affects request assembly but is not itself an instruction source.

## Compaction Rebuilds Active History

Before each Step, the runner estimates the complete model-visible request against the selected model's context window and reserved output headroom. When compaction is enabled, model limits are known, and enough older Session History is available, the runner may store a structured rolling summary plus bounded recent context instead of sending an over-budget request.

The full transcript remains durable. Active model history after the compaction boundary contains the summary and retained recent context; provider-native continuation state does not cross that boundary.

If automatic compaction is enabled and the provider reports context overflow before durable assistant output or tool execution, the runner may perform one overflow-triggered compaction and rebuild the same logical Step. A second overflow, any overflow after durable output, or an overflow when automatic compaction is disabled is terminal.

## Assistant Presets And Capability Snapshots

Every ordinary `assistant` root Session records a desensitized `assistantContract` summary on `session.created` and stores its private frozen execution snapshot atomically in `session_assistant_snapshot` (`SessionAssistantSnapshot`). Sessions created without `assistantAdoption` persist a `"default"` snapshot carrying default capabilities; adopting a preset (`source: "preset"`) or ad-hoc contract (`source: "ad-hoc"`) freezes the resolved preset guidance, capabilities, `PromptAsset` bodies, `SkillAsset` `SKILL.md` bodies plus sibling helper files, and healthy connected `MCPAsset` bindings (`serverName`, `relativePath`, `revision`, `transportFingerprint`, non-secret `credentialRef`, and sorted canonical tool list). Child Sessions and forks copy the parent's verified snapshot in the `session.created` or `session.forked` commit transaction, while session movement and revert retain it.

`Permission.assert` and `Permission.ask` enforce the frozen `capabilities` as an immutable ceiling over `session.permissions`, master overrides, saved approvals, hooks, and reusable/once scoped grants across root Sessions, children, and CodeMode. `memory: false` additionally skips personal memory instruction injection. Preset-linked Skills join the visible catalog, override same-ID ambient Skills, and serve their body and helper files exclusively from the frozen snapshot via virtual `@assistant-skill/<id>` paths without exposing or touching live source directories; unlinked ambient Skills retain Meta's live catalog behavior. Bound MCP servers re-verify transport and canonical tool-set digests on context selection, and Assistant MCP calls require per-call user approval (`ask` without saved or scoped grant consumption) while preserving explicit `deny`. Reminder rules (`kind === "reminder"`) settle atomically in `delivery` without inserting synthetic Session messages.

## Durable Events Are Session-Scoped

`sessions.log({ sessionID, after?, follow? })` verifies the Session and reads public durable Session events after an exclusive aggregate sequence. With `follow: true`, it subscribes before replay and emits one synchronization marker at the captured watermark before live durable events continue.

Live-only text, reasoning, tool-input, and compaction deltas are intentionally absent from replay. The instance-wide live event stream has different schemas and no replay guarantee.

There is no separate finite Session-history endpoint. Request/response consumers use authoritative Session projections such as messages, pending input, and context; replay consumers use the durable log.

## Recovery Boundaries Stay Explicit

An advisory wake is not itself crash recovery. Crash recovery is driven by a write-ahead execution claim that survives without a releasing terminal. Startup recovery resumes claimed top-level Sessions from durable projected history with bounded attempt accounting. It fails stale running tool projections before continuing, but it cannot prove whether an interrupted external operation already took effect and does not guarantee exactly-once provider or tool behavior.

A recovered local file write can therefore have an aborted receipt even when its bytes are already on disk. Check the file before retrying; recovery does not redispatch that original call.

Event replay ownership is separate from Session execution ownership. Local execution remains process-owned until clustering introduces an explicit placement and fencing protocol.

## Session Diagnostics And Billing Projections

Cumulative Session billing (`tokens`, `cost`, `unknownPriceAttempts`, `missingUsageAttempts`) is owned by the authoritative `Session` projection (`SessionTable`), which folds primary steps, retries, compactions, title generation, and reverted steps regardless of durable `EventTable` retention (`events.persist`). Public diagnostics (`cache-diagnostics`) read cumulative session billing from the `Session` projection and compute visible-message step/throughput/cache-reuse samples and recorded tool activity via bounded SQL batch scans without retaining full assistant histories in memory.

Per-request context window occupancy (`window`) and nine-category input attribution (`breakdown`) belong strictly to the single latest Physical Attempt (`assistantMessageID`, `attemptID`, `ordinal`, `model`):

- Single-iteration receipts with measured input and output yield a proven same-window occupancy `T = input + cache.read + cache.write + output + reasoning`.
- Multi-iteration or hosted-tool receipts retain billed totals separately from `window`; ending occupancy `T` is reported only when the final iteration exposes both complete `finalInputTokens` and `finalOutputTokens`.
- Missing usage, running attempts without a terminal receipt, legacy/unknown window provenance, or stale breakdowns from an earlier assistant/attempt/model never synthesize ending occupancy, remaining headroom, or 80% compaction eligibility.
- Across a multi-iteration stream, a new internal iteration invalidates the previous ending window. Supplemental usage for the same last iteration updates only the measured components; a cumulative billing update does not erase that window.
- If an HTTP hook changes the outgoing body, a measured total remains authoritative. Pre-dispatch category weights are usable only with explicit evidence that the original model input was retained. Without such evidence (including older observations), report the measured input as unattributed; never mix removed estimates or labels into a calibrated breakdown.
- An exhausted child-list cursor proves coverage of the direct parent query, not the entire descendant tree. When displaying descendants, unscanned branches remain discovered-only. Footer rendering does not initiate descendant scans.
- Child-session tool summaries (`GET /session/:sessionID/tool-summary`) are child-only at the same Location and return `404` for top-level roots or forks.
