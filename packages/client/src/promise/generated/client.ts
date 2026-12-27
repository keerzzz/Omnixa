import type {
  ServerInfoOutput,
  ServerLocalPackageInput,
  ServerLocalPackageOutput,
  ServerLocalPackageBindingInput,
  ServerLocalPackageBindingOutput,
  ServerPairOutput,
  ServerConnectInput,
  ServerConnectOutput,
  LocationGetInput,
  LocationGetOutput,
  LocationReloadOutput,
  AgentListInput,
  AgentListOutput,
  AgentGetInput,
  AgentGetOutput,
  ServerExecutionSourceListInput,
  ServerExecutionSourceListOutput,
  ServerExecutionSourceDiscoverInput,
  ServerExecutionSourceDiscoverOutput,
  ServerExecutionSourceGetPreferencesOutput,
  ServerExecutionSourceSetPreferencesInput,
  ServerExecutionSourceSetPreferencesOutput,
  ServerExecutionSourceSetEnabledInput,
  ServerExecutionSourceSetEnabledOutput,
  ServerExecutionSourceUpsertInstanceInput,
  ServerExecutionSourceUpsertInstanceOutput,
  ServerExecutionSourceRemoveInstanceInput,
  ServerExecutionSourceRemoveInstanceOutput,
  ServerPathIdentityCompareInput,
  ServerPathIdentityCompareOutput,
  ServerGrantListInput,
  ServerGrantListOutput,
  ServerGrantRevokeInput,
  ServerGrantRevokeOutput,
  ServerGrantSessionPermissionGrantInput,
  ServerGrantSessionPermissionGrantOutput,
  PluginListInput,
  PluginListOutput,
  PluginCheckInput,
  PluginCheckOutput,
  PluginUpdateInput,
  PluginUpdateOutput,
  SessionListInput,
  SessionListOutput,
  SessionStatsInput,
  SessionStatsOutput,
  SessionCreateInput,
  SessionCreateOutput,
  SessionPlanAgentInput,
  SessionPlanAgentOutput,
  SessionGetConsultationInput,
  SessionGetConsultationOutput,
  SessionCreateConsultationInput,
  SessionCreateConsultationOutput,
  SessionImportInput,
  SessionImportOutput,
  SessionExportInput,
  SessionExportOutput,
  SessionActiveOutput,
  SessionGetInput,
  SessionGetOutput,
  SessionRemoveInput,
  SessionRemoveOutput,
  SessionForkInput,
  SessionForkOutput,
  SessionSelectExecutorInput,
  SessionSelectExecutorOutput,
  SessionSwitchAgentInput,
  SessionSwitchAgentOutput,
  SessionSwitchModelInput,
  SessionSwitchModelOutput,
  SessionBindConnectionInput,
  SessionBindConnectionOutput,
  SessionPreviewExecutionSourceInput,
  SessionPreviewExecutionSourceOutput,
  SessionSwitchExecutionSourceInput,
  SessionSwitchExecutionSourceOutput,
  SessionBindingsInput,
  SessionBindingsOutput,
  SessionUpdateInput,
  SessionUpdateOutput,
  SessionMoveInput,
  SessionMoveOutput,
  SessionPromptInput,
  SessionPromptOutput,
  SessionCommandInput,
  SessionCommandOutput,
  SessionSkillInput,
  SessionSkillOutput,
  SessionSyntheticInput,
  SessionSyntheticOutput,
  SessionShellInput,
  SessionShellOutput,
  SessionCompactInput,
  SessionCompactOutput,
  SessionWaitInput,
  SessionWaitOutput,
  SessionRevertStageInput,
  SessionRevertStageOutput,
  SessionRevertClearInput,
  SessionRevertClearOutput,
  SessionRevertCommitInput,
  SessionRevertCommitOutput,
  SessionContextInput,
  SessionContextOutput,
  SessionDiffInput,
  SessionDiffOutput,
  SessionInboxListInput,
  SessionInboxListOutput,
  SessionInboxCancelInput,
  SessionInboxCancelOutput,
  SessionInboxUpdateInput,
  SessionInboxUpdateOutput,
  SessionInstructionsEntryListInput,
  SessionInstructionsEntryListOutput,
  SessionInstructionsEntryPutInput,
  SessionInstructionsEntryPutOutput,
  SessionInstructionsEntryRemoveInput,
  SessionInstructionsEntryRemoveOutput,
  SessionGenerateInput,
  SessionGenerateOutput,
  SessionLogInput,
  SessionLogOutput,
  SessionInterruptInput,
  SessionInterruptOutput,
  SessionBackgroundInput,
  SessionBackgroundOutput,
  SessionAnswerSourceInput,
  SessionAnswerSourceOutput,
  SessionMessageGetInput,
  SessionMessageGetOutput,
  SessionFormListInput,
  SessionFormListOutput,
  SessionFormCreateInput,
  SessionFormCreateOutput,
  SessionFormGetInput,
  SessionFormGetOutput,
  SessionFormReplyInput,
  SessionFormReplyOutput,
  SessionFormCancelInput,
  SessionFormCancelOutput,
  SessionEnvironmentInput,
  SessionEnvironmentOutput,
  SessionViewInput,
  SessionViewOutput,
  SessionGoalListInput,
  SessionGoalListOutput,
  SessionGoalGetInput,
  SessionGoalGetOutput,
  SessionGoalSetInput,
  SessionGoalSetOutput,
  SessionGoalEditInput,
  SessionGoalEditOutput,
  SessionGoalPauseInput,
  SessionGoalPauseOutput,
  SessionGoalResumeInput,
  SessionGoalResumeOutput,
  SessionGoalCancelInput,
  SessionGoalCancelOutput,
  SessionGoalConfirmInput,
  SessionGoalConfirmOutput,
  SessionCommunicationSendInput,
  SessionCommunicationSendOutput,
  SessionCommunicationReplyInput,
  SessionCommunicationReplyOutput,
  SessionCommunicationReadInput,
  SessionCommunicationReadOutput,
  SessionCommunicationListInput,
  SessionCommunicationListOutput,
  MessageListInput,
  MessageListOutput,
  ModelGroupDefinitionGetInput,
  ModelGroupDefinitionGetOutput,
  ModelGroupDefinitionSaveInput,
  ModelGroupDefinitionSaveOutput,
  ModelGroupDefinitionRemoveInput,
  ModelGroupDefinitionRemoveOutput,
  ModelListInput,
  ModelListOutput,
  ModelDefaultInput,
  ModelDefaultOutput,
  GenerateTextInput,
  GenerateTextOutput,
  ProviderListInput,
  ProviderListOutput,
  ProviderDiscoveryGetInput,
  ProviderDiscoveryGetOutput,
  ProviderDiscoveryPreviewInput,
  ProviderDiscoveryPreviewOutput,
  ProviderDiscoveryRefreshInput,
  ProviderDiscoveryRefreshOutput,
  ProviderDefinitionGetInput,
  ProviderDefinitionGetOutput,
  ProviderDefinitionSaveInput,
  ProviderDefinitionSaveOutput,
  ProviderDefinitionRemoveInput,
  ProviderDefinitionRemoveOutput,
  ProviderDefinitionProbeInput,
  ProviderDefinitionProbeOutput,
  ProviderGetInput,
  ProviderGetOutput,
  IntegrationListInput,
  IntegrationListOutput,
  IntegrationGetInput,
  IntegrationGetOutput,
  IntegrationWellknownAddInput,
  IntegrationWellknownAddOutput,
  IntegrationConnectKeyInput,
  IntegrationConnectKeyOutput,
  IntegrationConnectExternalInput,
  IntegrationConnectExternalOutput,
  IntegrationOauthConnectInput,
  IntegrationOauthConnectOutput,
  IntegrationOauthStatusInput,
  IntegrationOauthStatusOutput,
  IntegrationOauthCompleteInput,
  IntegrationOauthCompleteOutput,
  IntegrationOauthCancelInput,
  IntegrationOauthCancelOutput,
  IntegrationCommandConnectInput,
  IntegrationCommandConnectOutput,
  IntegrationCommandStatusInput,
  IntegrationCommandStatusOutput,
  IntegrationCommandCancelInput,
  IntegrationCommandCancelOutput,
  McpListInput,
  McpListOutput,
  McpAddInput,
  McpAddOutput,
  McpRemoveInput,
  McpRemoveOutput,
  McpConnectInput,
  McpConnectOutput,
  McpDisconnectInput,
  McpDisconnectOutput,
  McpResourceCatalogInput,
  McpResourceCatalogOutput,
  CredentialListOutput,
  CredentialCreateInput,
  CredentialCreateOutput,
  CredentialUpdateInput,
  CredentialUpdateOutput,
  CredentialActivateInput,
  CredentialActivateOutput,
  CredentialRemoveInput,
  CredentialRemoveOutput,
  ProjectListOutput,
  ProjectUpdateInput,
  ProjectUpdateOutput,
  FormListInput,
  FormListOutput,
  PermissionRequestListInput,
  PermissionRequestListOutput,
  PermissionSavedListInput,
  PermissionSavedListOutput,
  PermissionSavedRemoveInput,
  PermissionSavedRemoveOutput,
  PermissionCreateInput,
  PermissionCreateOutput,
  PermissionListInput,
  PermissionListOutput,
  PermissionGetInput,
  PermissionGetOutput,
  PermissionReplyInput,
  PermissionReplyOutput,
  FileReadInput,
  FileReadOutput,
  FileListInput,
  FileListOutput,
  FileFindInput,
  FileFindOutput,
  FileWriteInput,
  FileWriteOutput,
  CommandListInput,
  CommandListOutput,
  SkillListInput,
  SkillListOutput,
  RpcCallInput,
  RpcCallOutput,
  EventSubscribeOutput,
  PtyListInput,
  PtyListOutput,
  PtyCreateInput,
  PtyCreateOutput,
  PtyGetInput,
  PtyGetOutput,
  PtyUpdateInput,
  PtyUpdateOutput,
  PtyRemoveInput,
  PtyRemoveOutput,
  PtyConnectTokenInput,
  PtyConnectTokenOutput,
  ExperimentalPersistentPtyReadInput,
  ExperimentalPersistentPtyReadOutput,
  ExperimentalPersistentPtyListInput,
  ExperimentalPersistentPtyListOutput,
  ExperimentalPersistentPtyCreateInput,
  ExperimentalPersistentPtyCreateOutput,
  ExperimentalPersistentPtyShutdownOutput,
  ExperimentalPersistentPtyHandoffOutput,
  ExperimentalPersistentPtyGetInput,
  ExperimentalPersistentPtyGetOutput,
  ExperimentalPersistentPtyUpdateInput,
  ExperimentalPersistentPtyUpdateOutput,
  ExperimentalPersistentPtySnapshotInput,
  ExperimentalPersistentPtySnapshotOutput,
  ExperimentalPersistentPtyRemoveInput,
  ExperimentalPersistentPtyRemoveOutput,
  ExperimentalPersistentPtyConnectTokenInput,
  ExperimentalPersistentPtyConnectTokenOutput,
  ShellListInput,
  ShellListOutput,
  ShellCreateInput,
  ShellCreateOutput,
  ShellGetInput,
  ShellGetOutput,
  ShellOutputInput,
  ShellOutputOutput,
  ShellRemoveInput,
  ShellRemoveOutput,
  ReferenceListInput,
  ReferenceListOutput,
  WorktreeListInput,
  WorktreeListOutput,
  WorktreeCreateInput,
  WorktreeCreateOutput,
  WorktreeRemoveInput,
  WorktreeRemoveOutput,
  WorktreeRefreshInput,
  WorktreeRefreshOutput,
  VcsInitInput,
  VcsInitOutput,
  VcsGetInput,
  VcsGetOutput,
  VcsBaseInput,
  VcsBaseOutput,
  VcsStatusInput,
  VcsStatusOutput,
  VcsBranchListInput,
  VcsBranchListOutput,
  VcsDiffInput,
  VcsDiffOutput,
  DebugLocationListOutput,
  DebugLocationEvictInput,
  DebugLocationEvictOutput,
  MigrationV1StatusOutput,
  WebsearchProvidersInput,
  WebsearchProvidersOutput,
  WebsearchQueryInput,
  WebsearchQueryOutput,
  ConfigGetInput,
  ConfigGetOutput,
  ConfigShellsOutput,
  ConfigUpdateInput,
  ConfigUpdateOutput,
  PromptAssetListInput,
  PromptAssetListOutput,
  PromptAssetContentInput,
  PromptAssetContentOutput,
  PromptAssetSourceInput,
  PromptAssetSourceOutput,
  PromptAssetInspectInput,
  PromptAssetInspectOutput,
  PromptAssetApplyInput,
  PromptAssetApplyOutput,
  PromptAssetDeleteInput,
  PromptAssetDeleteOutput,
  PromptAssetRemoveInput,
  PromptAssetRemoveOutput,
  SkillAssetListInput,
  SkillAssetListOutput,
  SkillAssetContentInput,
  SkillAssetContentOutput,
  SkillAssetSourceInput,
  SkillAssetSourceOutput,
  SkillAssetInspectInput,
  SkillAssetInspectOutput,
  SkillAssetApplyInput,
  SkillAssetApplyOutput,
  SkillAssetDeleteInput,
  SkillAssetDeleteOutput,
  SkillAssetRemoveInput,
  SkillAssetRemoveOutput,
  McpAssetListInput,
  McpAssetListOutput,
  McpAssetContentInput,
  McpAssetContentOutput,
  McpAssetSourceInput,
  McpAssetSourceOutput,
  McpAssetApplyInput,
  McpAssetApplyOutput,
  McpAssetDeleteInput,
  McpAssetDeleteOutput,
  McpAssetRemoveInput,
  McpAssetRemoveOutput,
  CommandAssetListInput,
  CommandAssetListOutput,
  CommandAssetContentInput,
  CommandAssetContentOutput,
  CommandAssetSourceInput,
  CommandAssetSourceOutput,
  CommandAssetInspectInput,
  CommandAssetInspectOutput,
  CommandAssetApplyInput,
  CommandAssetApplyOutput,
  CommandAssetDeleteInput,
  CommandAssetDeleteOutput,
  CommandAssetRemoveInput,
  CommandAssetRemoveOutput,
  AgentAssetListInput,
  AgentAssetListOutput,
  AgentAssetContentInput,
  AgentAssetContentOutput,
  AgentAssetSourceInput,
  AgentAssetSourceOutput,
  AgentAssetApplyInput,
  AgentAssetApplyOutput,
  AgentAssetDeleteInput,
  AgentAssetDeleteOutput,
  AgentAssetRemoveInput,
  AgentAssetRemoveOutput,
  PluginAssetListInput,
  PluginAssetListOutput,
  PluginAssetContentInput,
  PluginAssetContentOutput,
  PluginAssetSourceInput,
  PluginAssetSourceOutput,
  PluginAssetApplyInput,
  PluginAssetApplyOutput,
  PluginAssetDeleteInput,
  PluginAssetDeleteOutput,
  PluginAssetRemoveInput,
  PluginAssetRemoveOutput,
  WorkflowAssetListInput,
  WorkflowAssetListOutput,
  WorkflowAssetContentInput,
  WorkflowAssetContentOutput,
  WorkflowAssetSourceInput,
  WorkflowAssetSourceOutput,
  WorkflowAssetApplyInput,
  WorkflowAssetApplyOutput,
  WorkflowAssetDeleteInput,
  WorkflowAssetDeleteOutput,
  WorkflowAssetRemoveInput,
  WorkflowAssetRemoveOutput,
  CustomProfileListInput,
  CustomProfileListOutput,
  CustomProfileContentInput,
  CustomProfileContentOutput,
  CustomProfileProposalInput,
  CustomProfileProposalOutput,
  CustomProfileApplyInput,
  CustomProfileApplyOutput,
  CustomProfileDeleteInput,
  CustomProfileDeleteOutput,
  CustomProfileRemoveInput,
  CustomProfileRemoveOutput,
  CustomCompositionPlanInput,
  CustomCompositionPlanOutput,
  CustomCompositionStartInput,
  CustomCompositionStartOutput,
  CustomCompositionAdoptInput,
  CustomCompositionAdoptOutput,
  CustomCompositionUpgradeInput,
  CustomCompositionUpgradeOutput,
  CustomCompositionHealthInput,
  CustomCompositionHealthOutput,
  CustomCompositionReferencesInput,
  CustomCompositionReferencesOutput,
  MemoryListOutput,
  MemoryPendingOutput,
  MemoryProposeInput,
  MemoryProposeOutput,
  MemoryConfirmInput,
  MemoryConfirmOutput,
  MemoryRejectInput,
  MemoryRejectOutput,
  MemoryEditInput,
  MemoryEditOutput,
  MemoryRemoveInput,
  MemoryRemoveOutput,
  KbListInput,
  KbListOutput,
  KbGetInput,
  KbGetOutput,
  KbCreateInput,
  KbCreateOutput,
  KbUpdateInput,
  KbUpdateOutput,
  KbRemoveInput,
  KbRemoveOutput,
  KbBacklinksInput,
  KbBacklinksOutput,
  KbDanglingInput,
  KbDanglingOutput,
  KbSearchInput,
  KbSearchOutput,
  NotebookListOutput,
  NotebookCreateInput,
  NotebookCreateOutput,
  NotebookGetInput,
  NotebookGetOutput,
  NotebookSourcesInput,
  NotebookSourcesOutput,
  NotebookSearchSourcesInput,
  NotebookSearchSourcesOutput,
  NotebookAddTextSourceInput,
  NotebookAddTextSourceOutput,
  NotebookGetSourceInput,
  NotebookGetSourceOutput,
  NotebookReviseSourceInput,
  NotebookReviseSourceOutput,
  NotebookGetVersionInput,
  NotebookGetVersionOutput,
  NotebookRemoveSourceInput,
  NotebookRemoveSourceOutput,
  NotebookNotesInput,
  NotebookNotesOutput,
  NotebookSaveNoteInput,
  NotebookSaveNoteOutput,
  NotebookAskInput,
  NotebookAskOutput,
  NotebookGenerateStudioInput,
  NotebookGenerateStudioOutput,
  NotebookRunsInput,
  NotebookRunsOutput,
  NotebookGetRunInput,
  NotebookGetRunOutput,
  NotebookSaveArtifactInput,
  NotebookSaveArtifactOutput,
  NotebookArtifactsInput,
  NotebookArtifactsOutput,
  NotebookPreviewPromoteInput,
  NotebookPreviewPromoteOutput,
  NotebookConfirmPromoteInput,
  NotebookConfirmPromoteOutput,
  SchedulePendingInput,
  SchedulePendingOutput,
  ScheduleListInput,
  ScheduleListOutput,
  ScheduleCancelInput,
  ScheduleCancelOutput,
  ScheduleCreateInput,
  ScheduleCreateOutput,
  ScheduleRulesInput,
  ScheduleRulesOutput,
  ScheduleRuleInput,
  ScheduleRuleOutput,
  ScheduleEditInput,
  ScheduleEditOutput,
  SchedulePauseInput,
  SchedulePauseOutput,
  ScheduleResumeInput,
  ScheduleResumeOutput,
  ScheduleCancelRuleInput,
  ScheduleCancelRuleOutput,
  ScheduleRunOnceInput,
  ScheduleRunOnceOutput,
  ScheduleRunsInput,
  ScheduleRunsOutput,
  ScheduleCancelRunInput,
  ScheduleCancelRunOutput,
  ScheduleDeliveryRecentInput,
  ScheduleDeliveryRecentOutput,
  ScheduleDeliveryInboxInput,
  ScheduleDeliveryInboxOutput,
  ScheduleDeliveryReadInput,
  ScheduleDeliveryReadOutput,
  ImportParserParseInput,
  ImportParserParseOutput,
  AgentTaskListInput,
  AgentTaskListOutput,
  WorkArtifactStatusInput,
  WorkArtifactStatusOutput,
  WorkArtifactApplyInput,
  WorkArtifactApplyOutput,
  WorkArtifactReviewInput,
  WorkArtifactReviewOutput,
  WorkPresetListInput,
  WorkPresetListOutput,
  WorkPresetContentInput,
  WorkPresetContentOutput,
  WorkPresetApplyInput,
  WorkPresetApplyOutput,
  WorkPresetRemoveInput,
  WorkPresetRemoveOutput,
  WorkPresetPreferencesInput,
  WorkPresetPreferencesOutput,
  AssistantPresetListInput,
  AssistantPresetListOutput,
  AssistantPresetContentInput,
  AssistantPresetContentOutput,
  AssistantPresetApplyInput,
  AssistantPresetApplyOutput,
  AssistantPresetRemoveInput,
  AssistantPresetRemoveOutput,
  AssistantPresetPreferencesInput,
  AssistantPresetPreferencesOutput,
  ControlPlaneMoveSessionInput,
  ControlPlaneMoveSessionOutput,
  ControlAuthSetInput,
  ControlAuthSetOutput,
  ControlAuthRemoveInput,
  ControlAuthRemoveOutput,
  ControlAppLogInput,
  ControlAppLogOutput,
  SyncStartInput,
  SyncStartOutput,
  SyncReplayInput,
  SyncReplayOutput,
  SyncStealInput,
  SyncStealOutput,
  SyncHistoryListInput,
  SyncHistoryListOutput,
  QuestionListInput,
  QuestionListOutput,
  QuestionReplyInput,
  QuestionReplyOutput,
  QuestionRejectInput,
  QuestionRejectOutput,
  DelegationResultInput,
  DelegationResultOutput,
  DelegationListInput,
  DelegationListOutput,
  DelegationCreateInput,
  DelegationCreateOutput,
  DelegationGetInput,
  DelegationGetOutput,
  DelegationAddParticipantInput,
  DelegationAddParticipantOutput,
  DelegationListTurnsInput,
  DelegationListTurnsOutput,
  DelegationAppendTurnInput,
  DelegationAppendTurnOutput,
  DelegationRetryInput,
  DelegationRetryOutput,
  DelegationReconcileInput,
  DelegationReconcileOutput,
  DelegationRetractRejectionInput,
  DelegationRetractRejectionOutput,
  DelegationSteerInput,
  DelegationSteerOutput,
  DelegationInterruptInput,
  DelegationInterruptOutput,
  DelegationCompleteInput,
  DelegationCompleteOutput,
  DelegationCloseInput,
  DelegationCloseOutput,
  DelegationArchiveInput,
  DelegationArchiveOutput,
  DelegationUnarchiveInput,
  DelegationUnarchiveOutput,
  DelegationForkInput,
  DelegationForkOutput,
  DelegationDeleteInput,
  DelegationDeleteOutput,
  ProjectCopyNameExperimentalProjectCopyGenerateNameInput,
  ProjectCopyNameExperimentalProjectCopyGenerateNameOutput,
  FileInstanceFindTextInput,
  FileInstanceFindTextOutput,
  FileInstanceFindFilesInput,
  FileInstanceFindFilesOutput,
  FileInstanceFindSymbolsInput,
  FileInstanceFindSymbolsOutput,
  FileInstanceFileListInput,
  FileInstanceFileListOutput,
  FileInstanceFileReadInput,
  FileInstanceFileReadOutput,
  FileInstanceFileStatusInput,
  FileInstanceFileStatusOutput,
  PtyInstancePtyShellsInput,
  PtyInstancePtyShellsOutput,
  PtyInstancePtyListInput,
  PtyInstancePtyListOutput,
  PtyInstancePtyCreateInput,
  PtyInstancePtyCreateOutput,
  PtyInstancePtyGetInput,
  PtyInstancePtyGetOutput,
  PtyInstancePtyUpdateInput,
  PtyInstancePtyUpdateOutput,
  PtyInstancePtyRemoveInput,
  PtyInstancePtyRemoveOutput,
  PtyInstancePtyConnectTokenInput,
  PtyInstancePtyConnectTokenOutput,
  ProjectInstanceProjectInstanceListInput,
  ProjectInstanceProjectInstanceListOutput,
  ProjectInstanceProjectInstanceCurrentInput,
  ProjectInstanceProjectInstanceCurrentOutput,
  ProjectInstanceProjectInstanceInitGitInput,
  ProjectInstanceProjectInstanceInitGitOutput,
  ProjectInstanceProjectInstanceUpdateInput,
  ProjectInstanceProjectInstanceUpdateOutput,
  ProjectInstanceProjectInstanceDirectoriesInput,
  ProjectInstanceProjectInstanceDirectoriesOutput,
  PermissionInstancePermissionListInput,
  PermissionInstancePermissionListOutput,
  PermissionInstancePermissionReplyInput,
  PermissionInstancePermissionReplyOutput,
  McpInstanceMcpStatusInput,
  McpInstanceMcpStatusOutput,
  McpInstanceMcpAddInput,
  McpInstanceMcpAddOutput,
  McpInstanceMcpAuthStartInput,
  McpInstanceMcpAuthStartOutput,
  McpInstanceMcpAuthCallbackInput,
  McpInstanceMcpAuthCallbackOutput,
  McpInstanceMcpAuthAuthenticateInput,
  McpInstanceMcpAuthAuthenticateOutput,
  McpInstanceMcpAuthRemoveInput,
  McpInstanceMcpAuthRemoveOutput,
  McpInstanceMcpConnectInput,
  McpInstanceMcpConnectOutput,
  McpInstanceMcpDisconnectInput,
  McpInstanceMcpDisconnectOutput,
  ConfigInstanceConfigInstanceGetInput,
  ConfigInstanceConfigInstanceGetOutput,
  ConfigInstanceConfigInstanceUpdateInput,
  ConfigInstanceConfigInstanceUpdateOutput,
  ConfigInstanceConfigInstanceProvidersInput,
  ConfigInstanceConfigInstanceProvidersOutput,
  WorkspaceInstanceExperimentalWorkspaceAdapterListInput,
  WorkspaceInstanceExperimentalWorkspaceAdapterListOutput,
  WorkspaceInstanceExperimentalWorkspaceListInput,
  WorkspaceInstanceExperimentalWorkspaceListOutput,
  WorkspaceInstanceExperimentalWorkspaceCreateInput,
  WorkspaceInstanceExperimentalWorkspaceCreateOutput,
  WorkspaceInstanceExperimentalWorkspaceSyncListInput,
  WorkspaceInstanceExperimentalWorkspaceSyncListOutput,
  WorkspaceInstanceExperimentalWorkspaceStatusInput,
  WorkspaceInstanceExperimentalWorkspaceStatusOutput,
  WorkspaceInstanceExperimentalWorkspaceRemoveInput,
  WorkspaceInstanceExperimentalWorkspaceRemoveOutput,
  WorkspaceInstanceExperimentalWorkspaceWarpInput,
  WorkspaceInstanceExperimentalWorkspaceWarpOutput,
  ProviderInstanceProviderInstanceListInput,
  ProviderInstanceProviderInstanceListOutput,
  ProviderInstanceProviderInstanceAuthInput,
  ProviderInstanceProviderInstanceAuthOutput,
  ProviderInstanceProviderInstanceOauthAuthorizeInput,
  ProviderInstanceProviderInstanceOauthAuthorizeOutput,
  ProviderInstanceProviderInstanceOauthCallbackInput,
  ProviderInstanceProviderInstanceOauthCallbackOutput,
  ProviderInstanceProviderInstanceDiscoverInput,
  ProviderInstanceProviderInstanceDiscoverOutput,
  InstanceInstanceInstanceInstanceDisposeInput,
  InstanceInstanceInstanceInstanceDisposeOutput,
  InstanceInstanceInstancePathGetInput,
  InstanceInstanceInstancePathGetOutput,
  InstanceInstanceInstanceVcsGetInput,
  InstanceInstanceInstanceVcsGetOutput,
  InstanceInstanceInstanceVcsStatusInput,
  InstanceInstanceInstanceVcsStatusOutput,
  InstanceInstanceInstanceVcsDiffInput,
  InstanceInstanceInstanceVcsDiffOutput,
  InstanceInstanceInstanceVcsDiffRawInput,
  InstanceInstanceInstanceVcsDiffRawOutput,
  InstanceInstanceInstanceVcsApplyInput,
  InstanceInstanceInstanceVcsApplyOutput,
  InstanceInstanceInstanceVcsStageInput,
  InstanceInstanceInstanceVcsStageOutput,
  InstanceInstanceInstanceVcsUnstageInput,
  InstanceInstanceInstanceVcsUnstageOutput,
  InstanceInstanceInstanceVcsCommitInput,
  InstanceInstanceInstanceVcsCommitOutput,
  InstanceInstanceInstanceVcsLogInput,
  InstanceInstanceInstanceVcsLogOutput,
  InstanceInstanceInstanceCommandListInput,
  InstanceInstanceInstanceCommandListOutput,
  InstanceInstanceInstanceAgentListInput,
  InstanceInstanceInstanceAgentListOutput,
  InstanceInstanceInstanceSkillListInput,
  InstanceInstanceInstanceSkillListOutput,
  InstanceInstanceInstanceLspStatusInput,
  InstanceInstanceInstanceLspStatusOutput,
  InstanceInstanceInstanceFormatterStatusInput,
  InstanceInstanceInstanceFormatterStatusOutput,
  SessionInstanceSessionInstanceSessionListInput,
  SessionInstanceSessionInstanceSessionListOutput,
  SessionInstanceSessionInstanceSessionStatusInput,
  SessionInstanceSessionInstanceSessionStatusOutput,
  SessionInstanceSessionInstanceSessionGetInput,
  SessionInstanceSessionInstanceSessionGetOutput,
  SessionInstanceSessionInstanceSessionChildrenInput,
  SessionInstanceSessionInstanceSessionChildrenOutput,
  SessionInstanceSessionInstanceSessionIdentityInput,
  SessionInstanceSessionInstanceSessionIdentityOutput,
  SessionInstanceSessionInstanceSessionTodoInput,
  SessionInstanceSessionInstanceSessionTodoOutput,
  SessionInstanceSessionInstanceSessionTaskUpdateInput,
  SessionInstanceSessionInstanceSessionTaskUpdateOutput,
  SessionInstanceSessionInstanceSessionTaskGetInput,
  SessionInstanceSessionInstanceSessionTaskGetOutput,
  SessionInstanceSessionInstanceSessionTaskPatchInput,
  SessionInstanceSessionInstanceSessionTaskPatchOutput,
  SessionInstanceSessionInstanceSessionTaskCreateInput,
  SessionInstanceSessionInstanceSessionTaskCreateOutput,
  SessionInstanceSessionInstanceSessionTaskDeleteInput,
  SessionInstanceSessionInstanceSessionTaskDeleteOutput,
  SessionInstanceSessionInstanceSessionTaskReorderInput,
  SessionInstanceSessionInstanceSessionTaskReorderOutput,
  SessionInstanceSessionInstanceSessionTaskDispatchInput,
  SessionInstanceSessionInstanceSessionTaskDispatchOutput,
  SessionInstanceSessionInstanceSessionTaskOperationsInput,
  SessionInstanceSessionInstanceSessionTaskOperationsOutput,
  SessionInstanceSessionInstanceSessionTaskOperationInput,
  SessionInstanceSessionInstanceSessionTaskOperationOutput,
  SessionInstanceSessionInstanceSessionTaskCancelOperationInput,
  SessionInstanceSessionInstanceSessionTaskCancelOperationOutput,
  SessionInstanceSessionInstanceSessionDiffInput,
  SessionInstanceSessionInstanceSessionDiffOutput,
  SessionInstanceSessionInstanceSessionMessagesInput,
  SessionInstanceSessionInstanceSessionMessagesOutput,
  SessionInstanceSessionInstanceSessionMessageInput,
  SessionInstanceSessionInstanceSessionMessageOutput,
  SessionInstanceSessionInstanceSessionCreateInput,
  SessionInstanceSessionInstanceSessionCreateOutput,
  SessionInstanceSessionInstanceSessionDeleteInput,
  SessionInstanceSessionInstanceSessionDeleteOutput,
  SessionInstanceSessionInstanceSessionUpdateInput,
  SessionInstanceSessionInstanceSessionUpdateOutput,
  SessionInstanceSessionInstanceSessionForkInput,
  SessionInstanceSessionInstanceSessionForkOutput,
  SessionInstanceSessionInstanceSessionAbortInput,
  SessionInstanceSessionInstanceSessionAbortOutput,
  SessionInstanceSessionInstanceSessionInitInput,
  SessionInstanceSessionInstanceSessionInitOutput,
  SessionInstanceSessionInstanceSessionShareInput,
  SessionInstanceSessionInstanceSessionShareOutput,
  SessionInstanceSessionInstanceSessionUnshareInput,
  SessionInstanceSessionInstanceSessionUnshareOutput,
  SessionInstanceSessionInstanceSessionSummarizeInput,
  SessionInstanceSessionInstanceSessionSummarizeOutput,
  SessionInstanceSessionInstanceSessionPromptInput,
  SessionInstanceSessionInstanceSessionPromptOutput,
  SessionInstanceSessionInstanceSessionPromptAsyncInput,
  SessionInstanceSessionInstanceSessionPromptAsyncOutput,
  SessionInstanceSessionInstanceSessionCommandInput,
  SessionInstanceSessionInstanceSessionCommandOutput,
  SessionInstanceSessionInstanceSessionShellInput,
  SessionInstanceSessionInstanceSessionShellOutput,
  SessionInstanceSessionInstanceSessionRevertInput,
  SessionInstanceSessionInstanceSessionRevertOutput,
  SessionInstanceSessionInstanceSessionUnrevertInput,
  SessionInstanceSessionInstanceSessionUnrevertOutput,
  SessionInstanceSessionInstancePermissionRespondInput,
  SessionInstanceSessionInstancePermissionRespondOutput,
  SessionInstanceSessionInstancePermissionOverrideGetInput,
  SessionInstanceSessionInstancePermissionOverrideGetOutput,
  SessionInstanceSessionInstancePermissionOverridePutInput,
  SessionInstanceSessionInstancePermissionOverridePutOutput,
  SessionInstanceSessionInstancePermissionOverrideDeleteInput,
  SessionInstanceSessionInstancePermissionOverrideDeleteOutput,
  SessionInstanceSessionInstanceSessionDeleteMessageInput,
  SessionInstanceSessionInstanceSessionDeleteMessageOutput,
  SessionInstanceSessionInstancePartDeleteInput,
  SessionInstanceSessionInstancePartDeleteOutput,
  SessionInstanceSessionInstancePartUpdateInput,
  SessionInstanceSessionInstancePartUpdateOutput,
  SessionInstanceSessionInstanceSessionCacheDiagnosticsInput,
  SessionInstanceSessionInstanceSessionCacheDiagnosticsOutput,
  SessionInstanceSessionInstanceSessionMetaInput,
  SessionInstanceSessionInstanceSessionMetaOutput,
  SessionInstanceSessionInstanceSessionProjectMemoryGetInput,
  SessionInstanceSessionInstanceSessionProjectMemoryGetOutput,
  SessionInstanceSessionInstanceSessionProjectMemoryRemoveInput,
  SessionInstanceSessionInstanceSessionProjectMemoryRemoveOutput,
  SessionInstanceSessionInstanceSessionToolSummaryInput,
  SessionInstanceSessionInstanceSessionToolSummaryOutput,
  SessionInstanceSessionInstanceSessionCompositionInput,
  SessionInstanceSessionInstanceSessionCompositionOutput,
  SessionInstanceSessionInstanceSessionWorkflowGetInput,
  SessionInstanceSessionInstanceSessionWorkflowGetOutput,
  SessionInstanceSessionInstanceSessionWorkflowRunInput,
  SessionInstanceSessionInstanceSessionWorkflowRunOutput,
  SessionInstanceSessionInstanceSessionWorkflowCancelRunInput,
  SessionInstanceSessionInstanceSessionWorkflowCancelRunOutput,
  SessionInstanceSessionInstanceSessionWorkflowCancelStepInput,
  SessionInstanceSessionInstanceSessionWorkflowCancelStepOutput,
  SessionInstanceSessionInstanceSessionWorkflowRetryStepInput,
  SessionInstanceSessionInstanceSessionWorkflowRetryStepOutput,
} from "./types.js"
import { ClientError } from "./client-error.js"

export interface ClientOptions {
  readonly baseUrl: string
  readonly fetch?: typeof globalThis.fetch
  readonly headers?: RequestInit["headers"]
}

export interface RequestOptions {
  readonly signal?: AbortSignal
  readonly headers?: RequestInit["headers"]
  /** Reports every chunk a streaming response receives, including keepalive comments that yield no event. */
  readonly onActivity?: () => void
}

interface RequestDescriptor {
  readonly method: string
  readonly path: string
  readonly query?: Record<string, unknown>
  readonly headers?: Record<string, unknown>
  readonly body?: unknown
  readonly binaryBody?: true
  readonly successStatus: number
  readonly declaredStatuses: ReadonlyArray<number>
  readonly empty: boolean
  readonly binary?: true
}

const maxSseEventBytes = 16 * 1024 * 1024

function isSseRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function isSseArray(value: unknown): value is Array<unknown> {
  return Array.isArray(value)
}

// This receives a JSON.parse tree; traversal does not transform its values.
function isSseJson(value: unknown): boolean {
  const pending: unknown[] = [value]
  while (pending.length > 0) {
    const item = pending.pop()
    if (item === null || typeof item === "string" || typeof item === "boolean") continue
    if (typeof item === "number") {
      if (!Number.isFinite(item)) return false
      continue
    }
    if (isSseArray(item)) {
      item.forEach((value) => pending.push(value))
      continue
    }
    if (!isSseRecord(item)) return false
    Object.values(item).forEach((value) => pending.push(value))
  }
  return true
}

function sseValue0(value: unknown): boolean {
  return typeof value === "string" && typeof value === "string" && value.startsWith("evt_")
}

function sseValue1(value: unknown): boolean {
  return typeof value === "number" && Number.isFinite(value)
}

function sseValue2(value: unknown): boolean {
  return typeof value === "string"
}

function sseValue3(value: unknown): boolean {
  return true
}

function sseValue4(value: unknown): boolean {
  return isSseRecord(value) && Object.entries(value).every(([key, item]) => !sseValue2(key) || sseValue3(item))
}

function sseValue5(value: unknown): boolean {
  return value === "session.created"
}

function sseValue6(value: unknown): boolean {
  return typeof value === "number" && Number.isSafeInteger(value) && typeof value === "number" && value >= 0
}

function sseValue7(value: unknown): boolean {
  return value === 1
}

function sseValue8(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "aggregateID") &&
    sseValue2(value["aggregateID"]) &&
    Object.hasOwn(value, "seq") &&
    sseValue6(value["seq"]) &&
    Object.hasOwn(value, "version") &&
    sseValue7(value["version"])
  )
}

function sseValue9(value: unknown): boolean {
  return typeof value === "string" && typeof value === "string" && value.startsWith("wrk")
}

function sseValue10(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "directory") &&
    sseValue2(value["directory"]) &&
    (!Object.hasOwn(value, "workspaceID") || sseValue9(value["workspaceID"]))
  )
}

function sseValue11(value: unknown): boolean {
  return typeof value === "string" && typeof value === "string" && value.startsWith("ses")
}

function sseValue12(value: unknown): boolean {
  return value === "chat"
}

function sseValue13(value: unknown): boolean {
  return value === "coding"
}

function sseValue14(value: unknown): boolean {
  return value === "work"
}

function sseValue15(value: unknown): boolean {
  return value === "assistant"
}

function sseValue16(value: unknown): boolean {
  return value === "custom"
}

function sseValue17(value: unknown): boolean {
  return sseValue12(value) || sseValue13(value) || sseValue14(value) || sseValue15(value) || sseValue16(value)
}

function sseValue18(value: unknown): boolean {
  return value === "it-development"
}

function sseValue19(value: unknown): boolean {
  return value === "video-creation"
}

function sseValue20(value: unknown): boolean {
  return value === "academic"
}

function sseValue21(value: unknown): boolean {
  return value === "general-office"
}

function sseValue22(value: unknown): boolean {
  return sseValue18(value) || sseValue19(value) || sseValue20(value) || sseValue21(value)
}

function sseValue23(value: unknown): boolean {
  return value === "preset"
}

function sseValue24(value: unknown): boolean {
  return (
    typeof value === "string" &&
    (typeof value === "string" || isSseArray(value) || isSseRecord(value)) &&
    typeof value.length === "number" &&
    value.length >= 64 &&
    (typeof value === "string" || isSseArray(value) || isSseRecord(value)) &&
    typeof value.length === "number" &&
    value.length <= 64 &&
    typeof value === "string" &&
    new RegExp("^[0-9a-f]{64}$", "").test(value)
  )
}

function sseValue25(value: unknown): boolean {
  return value === "markdown"
}

function sseValue26(value: unknown): boolean {
  return value === "table"
}

function sseValue27(value: unknown): boolean {
  return value === "mixed"
}

function sseValue28(value: unknown): boolean {
  return sseValue25(value) || sseValue26(value) || sseValue27(value)
}

function sseValue29(value: unknown): boolean {
  return value === undefined
}

function sseValue30(value: unknown): boolean {
  return sseValue2(value) || sseValue29(value)
}

function sseValue31(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "title") &&
    sseValue2(value["title"]) &&
    Object.hasOwn(value, "filename") &&
    sseValue2(value["filename"]) &&
    (!Object.hasOwn(value, "relativeDir") || sseValue30(value["relativeDir"]))
  )
}

function sseValue32(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "outputType") &&
    sseValue28(value["outputType"]) &&
    Object.hasOwn(value, "artifact") &&
    sseValue31(value["artifact"])
  )
}

function sseValue33(value: unknown): boolean {
  return value === "work-orchestrator"
}

function sseValue34(value: unknown): boolean {
  return value === "meta"
}

function sseValue35(value: unknown): boolean {
  return sseValue33(value) || sseValue34(value)
}

function sseValue36(value: unknown): boolean {
  return sseValue34(value) || sseValue33(value)
}

function sseValue37(value: unknown): boolean {
  return typeof value === "boolean"
}

function sseValue38(value: unknown): boolean {
  return value === "agent"
}

function sseValue39(value: unknown): boolean {
  return false
}

function sseValue40(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "kind") &&
    sseValue38(value["kind"]) &&
    Object.hasOwn(value, "relativePath") &&
    sseValue2(value["relativePath"]) &&
    Object.hasOwn(value, "revision") &&
    sseValue24(value["revision"]) &&
    (!Object.hasOwn(value, "target") || sseValue39(value["target"]))
  )
}

function sseValue41(value: unknown): boolean {
  return value === "prompt"
}

function sseValue42(value: unknown): boolean {
  return value === "project"
}

function sseValue43(value: unknown): boolean {
  return value === "global"
}

function sseValue44(value: unknown): boolean {
  return value === "location"
}

function sseValue45(value: unknown): boolean {
  return sseValue42(value) || sseValue43(value) || sseValue44(value)
}

function sseValue46(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "scope") &&
    sseValue45(value["scope"]) &&
    Object.hasOwn(value, "root") &&
    sseValue2(value["root"])
  )
}

function sseValue47(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "kind") &&
    sseValue41(value["kind"]) &&
    Object.hasOwn(value, "relativePath") &&
    sseValue2(value["relativePath"]) &&
    Object.hasOwn(value, "revision") &&
    sseValue24(value["revision"]) &&
    (!Object.hasOwn(value, "target") || sseValue46(value["target"]))
  )
}

function sseValue48(value: unknown): boolean {
  return value === "skill"
}

function sseValue49(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "kind") &&
    sseValue48(value["kind"]) &&
    Object.hasOwn(value, "relativePath") &&
    sseValue2(value["relativePath"]) &&
    Object.hasOwn(value, "revision") &&
    sseValue24(value["revision"]) &&
    (!Object.hasOwn(value, "target") || sseValue46(value["target"]))
  )
}

function sseValue50(value: unknown): boolean {
  return value === "workflow"
}

function sseValue51(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "kind") &&
    sseValue50(value["kind"]) &&
    Object.hasOwn(value, "relativePath") &&
    sseValue2(value["relativePath"]) &&
    Object.hasOwn(value, "revision") &&
    sseValue24(value["revision"]) &&
    (!Object.hasOwn(value, "target") || sseValue39(value["target"]))
  )
}

function sseValue52(value: unknown): boolean {
  return value === "command"
}

function sseValue53(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "kind") &&
    sseValue52(value["kind"]) &&
    Object.hasOwn(value, "relativePath") &&
    sseValue2(value["relativePath"]) &&
    Object.hasOwn(value, "revision") &&
    sseValue24(value["revision"]) &&
    (!Object.hasOwn(value, "target") || sseValue46(value["target"]))
  )
}

function sseValue54(value: unknown): boolean {
  return value === "mcp"
}

function sseValue55(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "kind") &&
    sseValue54(value["kind"]) &&
    Object.hasOwn(value, "relativePath") &&
    sseValue2(value["relativePath"]) &&
    Object.hasOwn(value, "revision") &&
    sseValue24(value["revision"]) &&
    (!Object.hasOwn(value, "target") || sseValue39(value["target"]))
  )
}

function sseValue56(value: unknown): boolean {
  return (
    sseValue40(value) ||
    sseValue47(value) ||
    sseValue49(value) ||
    sseValue51(value) ||
    sseValue53(value) ||
    sseValue55(value)
  )
}

function sseValue57(value: unknown): boolean {
  return isSseArray(value) && value.length >= 0 && value.slice(0).every(sseValue56)
}

function sseValue58(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "source") &&
    sseValue23(value["source"]) &&
    Object.hasOwn(value, "contractVersion") &&
    sseValue7(value["contractVersion"]) &&
    Object.hasOwn(value, "presetID") &&
    sseValue2(value["presetID"]) &&
    Object.hasOwn(value, "revision") &&
    sseValue24(value["revision"]) &&
    Object.hasOwn(value, "output") &&
    sseValue32(value["output"]) &&
    (!Object.hasOwn(value, "recommendedAgent") || sseValue35(value["recommendedAgent"])) &&
    (!Object.hasOwn(value, "coordinator") || sseValue36(value["coordinator"])) &&
    (!Object.hasOwn(value, "requireReview") || sseValue37(value["requireReview"])) &&
    (!Object.hasOwn(value, "linkedAssets") || sseValue57(value["linkedAssets"]))
  )
}

function sseValue59(value: unknown): boolean {
  return sseValue32(value) || sseValue29(value)
}

function sseValue60(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "source") &&
    sseValue50(value["source"]) &&
    Object.hasOwn(value, "contractVersion") &&
    sseValue7(value["contractVersion"]) &&
    Object.hasOwn(value, "workflowID") &&
    sseValue2(value["workflowID"]) &&
    Object.hasOwn(value, "revision") &&
    sseValue24(value["revision"]) &&
    (!Object.hasOwn(value, "output") || sseValue59(value["output"])) &&
    (!Object.hasOwn(value, "recommendedAgent") || sseValue35(value["recommendedAgent"])) &&
    (!Object.hasOwn(value, "coordinator") || sseValue36(value["coordinator"])) &&
    (!Object.hasOwn(value, "requireReview") || sseValue37(value["requireReview"])) &&
    (!Object.hasOwn(value, "linkedAssets") || sseValue57(value["linkedAssets"]))
  )
}

function sseValue61(value: unknown): boolean {
  return value === "ad-hoc"
}

function sseValue62(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "source") &&
    sseValue61(value["source"]) &&
    Object.hasOwn(value, "contractVersion") &&
    sseValue7(value["contractVersion"]) &&
    (!Object.hasOwn(value, "output") || sseValue59(value["output"])) &&
    (!Object.hasOwn(value, "recommendedAgent") || sseValue35(value["recommendedAgent"])) &&
    (!Object.hasOwn(value, "coordinator") || sseValue36(value["coordinator"])) &&
    (!Object.hasOwn(value, "requireReview") || sseValue37(value["requireReview"])) &&
    (!Object.hasOwn(value, "linkedAssets") || sseValue57(value["linkedAssets"]))
  )
}

function sseValue63(value: unknown): boolean {
  return sseValue58(value) || sseValue60(value) || sseValue62(value)
}

function sseValue64(value: unknown): boolean {
  return value === "default"
}

function sseValue65(value: unknown): boolean {
  return sseValue64(value) || sseValue23(value) || sseValue61(value)
}

function sseValue66(value: unknown): boolean {
  return value === "build"
}

function sseValue67(value: unknown): boolean {
  return value === "plan"
}

function sseValue68(value: unknown): boolean {
  return sseValue34(value) || sseValue66(value) || sseValue67(value)
}

function sseValue69(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "contractVersion") &&
    sseValue7(value["contractVersion"]) &&
    Object.hasOwn(value, "source") &&
    sseValue65(value["source"]) &&
    (!Object.hasOwn(value, "presetID") || sseValue2(value["presetID"])) &&
    (!Object.hasOwn(value, "presetTitle") || sseValue2(value["presetTitle"])) &&
    (!Object.hasOwn(value, "presetRevision") || sseValue24(value["presetRevision"])) &&
    (!Object.hasOwn(value, "recommendedAgent") || sseValue68(value["recommendedAgent"])) &&
    Object.hasOwn(value, "snapshotDigest") &&
    sseValue24(value["snapshotDigest"])
  )
}

function sseValue70(value: unknown): boolean {
  return value === "credential"
}

function sseValue71(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "type") &&
    sseValue70(value["type"]) &&
    Object.hasOwn(value, "id") &&
    sseValue2(value["id"])
  )
}

function sseValue72(value: unknown): boolean {
  return value === "env"
}

function sseValue73(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "type") &&
    sseValue72(value["type"]) &&
    Object.hasOwn(value, "name") &&
    sseValue2(value["name"])
  )
}

function sseValue74(value: unknown): boolean {
  return sseValue71(value) || sseValue73(value)
}

function sseValue75(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue2(value["id"]) &&
    Object.hasOwn(value, "providerID") &&
    sseValue2(value["providerID"]) &&
    (!Object.hasOwn(value, "variant") || sseValue2(value["variant"])) &&
    (!Object.hasOwn(value, "connection") || sseValue74(value["connection"]))
  )
}

function sseValue76(value: unknown): boolean {
  return value === "group"
}

function sseValue77(value: unknown): boolean {
  return (
    typeof value === "string" &&
    (typeof value === "string" || isSseArray(value) || isSseRecord(value)) &&
    typeof value.length === "number" &&
    value.length >= 1 &&
    typeof value === "string" &&
    new RegExp("^[^/#]+$", "u").test(value)
  )
}

function sseValue78(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "type") &&
    sseValue76(value["type"]) &&
    Object.hasOwn(value, "groupID") &&
    sseValue77(value["groupID"])
  )
}

function sseValue79(value: unknown): boolean {
  return sseValue75(value) || sseValue78(value)
}

function sseValue80(value: unknown): boolean {
  return isSseRecord(value) && Object.entries(value).every(([key, item]) => !sseValue2(key) || sseValue74(item))
}

function sseValue81(value: unknown): boolean {
  return (
    typeof value === "string" &&
    (typeof value === "string" || isSseArray(value) || isSseRecord(value)) &&
    typeof value.length === "number" &&
    value.length >= 1
  )
}

function sseValue82(value: unknown): boolean {
  return value === "native_default"
}

function sseValue83(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "mode") &&
    sseValue82(value["mode"]) &&
    (!Object.hasOwn(value, "instanceID") || sseValue2(value["instanceID"])) &&
    (!Object.hasOwn(value, "configProfile") || sseValue2(value["configProfile"]))
  )
}

function sseValue84(value: unknown): boolean {
  return value === "managed"
}

function sseValue85(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "mode") &&
    sseValue84(value["mode"]) &&
    (!Object.hasOwn(value, "instanceID") || sseValue2(value["instanceID"])) &&
    Object.hasOwn(value, "providerID") &&
    sseValue2(value["providerID"]) &&
    (!Object.hasOwn(value, "credentialID") || sseValue2(value["credentialID"])) &&
    (!Object.hasOwn(value, "modelID") || sseValue2(value["modelID"])) &&
    (!Object.hasOwn(value, "baseURL") || sseValue2(value["baseURL"]))
  )
}

function sseValue86(value: unknown): boolean {
  return sseValue83(value) || sseValue85(value)
}

function sseValue87(value: unknown): boolean {
  return typeof value === "number"
}

function sseValue88(value: unknown): boolean {
  return value === null
}

function sseValue89(value: unknown): boolean {
  return sseValue2(value) || sseValue87(value) || sseValue37(value) || sseValue88(value)
}

function sseValue90(value: unknown): boolean {
  return isSseRecord(value) && Object.entries(value).every(([key, item]) => !sseValue2(key) || sseValue89(item))
}

function sseValue91(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue2(value["id"]) &&
    Object.hasOwn(value, "revision") &&
    sseValue2(value["revision"])
  )
}

function sseValue92(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "planDigest") &&
    sseValue2(value["planDigest"]) &&
    Object.hasOwn(value, "executionDigest") &&
    sseValue2(value["executionDigest"]) &&
    Object.hasOwn(value, "location") &&
    sseValue10(value["location"]) &&
    Object.hasOwn(value, "selectionKey") &&
    sseValue2(value["selectionKey"]) &&
    Object.hasOwn(value, "sourceID") &&
    sseValue81(value["sourceID"]) &&
    Object.hasOwn(value, "contributionID") &&
    sseValue2(value["contributionID"]) &&
    Object.hasOwn(value, "producer") &&
    sseValue91(value["producer"]) &&
    Object.hasOwn(value, "connectionKey") &&
    sseValue2(value["connectionKey"]) &&
    Object.hasOwn(value, "token") &&
    sseValue2(value["token"])
  )
}

function sseValue93(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "source") &&
    sseValue81(value["source"]) &&
    (!Object.hasOwn(value, "contributionID") || sseValue2(value["contributionID"])) &&
    (!Object.hasOwn(value, "connection") || sseValue86(value["connection"])) &&
    (!Object.hasOwn(value, "model") || sseValue2(value["model"])) &&
    (!Object.hasOwn(value, "modelProvider") || sseValue2(value["modelProvider"])) &&
    (!Object.hasOwn(value, "options") || sseValue90(value["options"])) &&
    (!Object.hasOwn(value, "adoption") || sseValue92(value["adoption"]))
  )
}

function sseValue94(value: unknown): boolean {
  return typeof value === "number" && Number.isFinite(value) && typeof value === "number" && value > 0
}

function sseValue95(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "ref") &&
    sseValue74(value["ref"]) &&
    (!Object.hasOwn(value, "weight") || sseValue94(value["weight"]))
  )
}

function sseValue96(value: unknown): boolean {
  return isSseArray(value) && value.length >= 0 && value.slice(0).every(sseValue95)
}

function sseValue97(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue2(value["id"]) &&
    Object.hasOwn(value, "providerID") &&
    sseValue2(value["providerID"]) &&
    (!Object.hasOwn(value, "variant") || sseValue2(value["variant"])) &&
    (!Object.hasOwn(value, "weight") || sseValue94(value["weight"])) &&
    (!Object.hasOwn(value, "connections") || sseValue96(value["connections"]))
  )
}

function sseValue98(value: unknown): boolean {
  return isSseArray(value) && value.length >= 0 && value.slice(0).every(sseValue97)
}

function sseValue99(value: unknown): boolean {
  return value === "order"
}

function sseValue100(value: unknown): boolean {
  return value === "rotate"
}

function sseValue101(value: unknown): boolean {
  return value === "weight"
}

function sseValue102(value: unknown): boolean {
  return value === "fast"
}

function sseValue103(value: unknown): boolean {
  return value === "cheap"
}

function sseValue104(value: unknown): boolean {
  return value === "smart"
}

function sseValue105(value: unknown): boolean {
  return value === "usage"
}

function sseValue106(value: unknown): boolean {
  return value === "pace"
}

function sseValue107(value: unknown): boolean {
  return value === "free"
}

function sseValue108(value: unknown): boolean {
  return value === "expiring"
}

function sseValue109(value: unknown): boolean {
  return value === "drain"
}

function sseValue110(value: unknown): boolean {
  return (
    sseValue99(value) ||
    sseValue100(value) ||
    sseValue101(value) ||
    sseValue102(value) ||
    sseValue103(value) ||
    sseValue104(value) ||
    sseValue105(value) ||
    sseValue106(value) ||
    sseValue107(value) ||
    sseValue108(value) ||
    sseValue109(value)
  )
}

function sseValue111(value: unknown): boolean {
  return value === "turn"
}

function sseValue112(value: unknown): boolean {
  return value === "session"
}

function sseValue113(value: unknown): boolean {
  return value === "off"
}

function sseValue114(value: unknown): boolean {
  return sseValue111(value) || sseValue112(value) || sseValue113(value)
}

function sseValue115(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "groupID") &&
    sseValue77(value["groupID"]) &&
    Object.hasOwn(value, "members") &&
    sseValue98(value["members"]) &&
    Object.hasOwn(value, "strategy") &&
    sseValue110(value["strategy"]) &&
    Object.hasOwn(value, "affinity") &&
    sseValue114(value["affinity"]) &&
    Object.hasOwn(value, "behaviorDigest") &&
    sseValue2(value["behaviorDigest"])
  )
}

function sseValue116(value: unknown): boolean {
  return value === "root"
}

function sseValue117(value: unknown): boolean {
  return typeof value === "string" && typeof value === "string" && value.startsWith("mag")
}

function sseValue118(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "kind") &&
    sseValue116(value["kind"]) &&
    Object.hasOwn(value, "metaAgentID") &&
    sseValue117(value["metaAgentID"]) &&
    Object.hasOwn(value, "rootSessionID") &&
    sseValue11(value["rootSessionID"])
  )
}

function sseValue119(value: unknown): boolean {
  return value === "child"
}

function sseValue120(value: unknown): boolean {
  return value === "tool"
}

function sseValue121(value: unknown): boolean {
  return value === "preference"
}

function sseValue122(value: unknown): boolean {
  return sseValue120(value) || sseValue121(value) || sseValue38(value) || sseValue112(value)
}

function sseValue123(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "agent") &&
    sseValue2(value["agent"]) &&
    Object.hasOwn(value, "model") &&
    sseValue79(value["model"]) &&
    (!Object.hasOwn(value, "groupBehavior") || sseValue115(value["groupBehavior"])) &&
    Object.hasOwn(value, "source") &&
    sseValue122(value["source"])
  )
}

function sseValue124(value: unknown): boolean {
  return value === "task"
}

function sseValue125(value: unknown): boolean {
  return (
    typeof value === "string" &&
    typeof value === "string" &&
    new RegExp("^dlg_[A-Za-z0-9][A-Za-z0-9_-]*$", "").test(value) &&
    (typeof value === "string" || isSseArray(value) || isSseRecord(value)) &&
    typeof value.length === "number" &&
    value.length <= 128
  )
}

function sseValue126(value: unknown): boolean {
  return (
    typeof value === "string" &&
    typeof value === "string" &&
    new RegExp("^par_[A-Za-z0-9][A-Za-z0-9_-]*$", "").test(value) &&
    (typeof value === "string" || isSseArray(value) || isSseRecord(value)) &&
    typeof value.length === "number" &&
    value.length <= 128
  )
}

function sseValue127(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "kind") &&
    sseValue124(value["kind"]) &&
    Object.hasOwn(value, "delegationID") &&
    sseValue125(value["delegationID"]) &&
    Object.hasOwn(value, "participantID") &&
    sseValue126(value["participantID"])
  )
}

function sseValue128(value: unknown): boolean {
  return value === "subagent"
}

function sseValue129(value: unknown): boolean {
  return typeof value === "string" && typeof value === "string" && value.startsWith("msg_")
}

function sseValue130(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "kind") &&
    sseValue128(value["kind"]) &&
    Object.hasOwn(value, "assistantMessageID") &&
    sseValue129(value["assistantMessageID"]) &&
    Object.hasOwn(value, "toolCallID") &&
    sseValue2(value["toolCallID"])
  )
}

function sseValue131(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "kind") &&
    sseValue50(value["kind"]) &&
    Object.hasOwn(value, "runID") &&
    sseValue2(value["runID"]) &&
    Object.hasOwn(value, "stepRunID") &&
    sseValue2(value["stepRunID"]) &&
    Object.hasOwn(value, "inputID") &&
    sseValue129(value["inputID"])
  )
}

function sseValue132(value: unknown): boolean {
  return sseValue127(value) || sseValue130(value) || sseValue131(value)
}

function sseValue133(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "kind") &&
    sseValue119(value["kind"]) &&
    Object.hasOwn(value, "metaAgentID") &&
    sseValue117(value["metaAgentID"]) &&
    Object.hasOwn(value, "rootSessionID") &&
    sseValue11(value["rootSessionID"]) &&
    Object.hasOwn(value, "executor") &&
    sseValue123(value["executor"]) &&
    Object.hasOwn(value, "source") &&
    sseValue132(value["source"])
  )
}

function sseValue134(value: unknown): boolean {
  return sseValue118(value) || sseValue133(value)
}

function sseValue135(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "agent") &&
    sseValue2(value["agent"]) &&
    (!Object.hasOwn(value, "model") || sseValue79(value["model"]))
  )
}

function sseValue136(value: unknown): boolean {
  return isSseJson(value)
}

function sseValue137(value: unknown): boolean {
  return isSseRecord(value) && Object.entries(value).every(([key, item]) => !sseValue2(key) || sseValue136(item))
}

function sseValue138(value: unknown): boolean {
  return value === "allow"
}

function sseValue139(value: unknown): boolean {
  return value === "deny"
}

function sseValue140(value: unknown): boolean {
  return value === "ask"
}

function sseValue141(value: unknown): boolean {
  return sseValue138(value) || sseValue139(value) || sseValue140(value)
}

function sseValue142(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "action") &&
    sseValue2(value["action"]) &&
    Object.hasOwn(value, "resource") &&
    sseValue2(value["resource"]) &&
    Object.hasOwn(value, "effect") &&
    sseValue141(value["effect"])
  )
}

function sseValue143(value: unknown): boolean {
  return isSseArray(value) && value.length >= 0 && value.slice(0).every(sseValue142)
}

function sseValue144(value: unknown): boolean {
  return value === "before"
}

function sseValue145(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "type") &&
    sseValue144(value["type"]) &&
    Object.hasOwn(value, "messageID") &&
    sseValue129(value["messageID"])
  )
}

function sseValue146(value: unknown): boolean {
  return value === "through"
}

function sseValue147(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "type") &&
    sseValue146(value["type"]) &&
    Object.hasOwn(value, "messageID") &&
    sseValue129(value["messageID"])
  )
}

function sseValue148(value: unknown): boolean {
  return sseValue145(value) || sseValue147(value)
}

function sseValue149(value: unknown): boolean {
  return isSseArray(value) && value.length >= 0 && value.slice(0).every(sseValue129)
}

function sseValue150(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "messageID") &&
    sseValue129(value["messageID"]) &&
    Object.hasOwn(value, "type") &&
    sseValue2(value["type"]) &&
    Object.hasOwn(value, "reason") &&
    sseValue2(value["reason"])
  )
}

function sseValue151(value: unknown): boolean {
  return isSseArray(value) && value.length >= 0 && value.slice(0).every(sseValue150)
}

function sseValue152(value: unknown): boolean {
  return (
    typeof value === "string" &&
    typeof value === "string" &&
    new RegExp("^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$", "u").test(value)
  )
}

function sseValue153(value: unknown): boolean {
  return value === "inline"
}

function sseValue154(value: unknown): boolean {
  return isSseRecord(value) && Object.hasOwn(value, "type") && sseValue153(value["type"])
}

function sseValue155(value: unknown): boolean {
  return value === "uri"
}

function sseValue156(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "type") &&
    sseValue155(value["type"]) &&
    Object.hasOwn(value, "uri") &&
    sseValue2(value["uri"])
  )
}

function sseValue157(value: unknown): boolean {
  return sseValue154(value) || sseValue156(value)
}

function sseValue158(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "start") &&
    sseValue1(value["start"]) &&
    Object.hasOwn(value, "end") &&
    sseValue1(value["end"]) &&
    Object.hasOwn(value, "text") &&
    sseValue2(value["text"])
  )
}

function sseValue159(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "data") &&
    sseValue152(value["data"]) &&
    Object.hasOwn(value, "mime") &&
    sseValue2(value["mime"]) &&
    Object.hasOwn(value, "source") &&
    sseValue157(value["source"]) &&
    (!Object.hasOwn(value, "name") || sseValue2(value["name"])) &&
    (!Object.hasOwn(value, "description") || sseValue2(value["description"])) &&
    (!Object.hasOwn(value, "mention") || sseValue158(value["mention"]))
  )
}

function sseValue160(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "sourceSessionID") &&
    sseValue11(value["sourceSessionID"]) &&
    Object.hasOwn(value, "boundary") &&
    sseValue148(value["boundary"]) &&
    Object.hasOwn(value, "boundarySeq") &&
    sseValue6(value["boundarySeq"]) &&
    Object.hasOwn(value, "sourceMessageIDs") &&
    sseValue149(value["sourceMessageIDs"]) &&
    Object.hasOwn(value, "digest") &&
    sseValue2(value["digest"]) &&
    Object.hasOwn(value, "omissions") &&
    sseValue151(value["omissions"]) &&
    Object.hasOwn(value, "file") &&
    sseValue159(value["file"])
  )
}

function sseValue161(value: unknown): boolean {
  return sseValue160(value)
}

function sseValue162(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "firstMessageID") &&
    sseValue129(value["firstMessageID"]) &&
    Object.hasOwn(value, "reference") &&
    sseValue161(value["reference"])
  )
}

function sseValue163(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "sessionID") &&
    sseValue11(value["sessionID"]) &&
    Object.hasOwn(value, "projectID") &&
    sseValue2(value["projectID"]) &&
    Object.hasOwn(value, "location") &&
    sseValue10(value["location"]) &&
    (!Object.hasOwn(value, "subpath") || sseValue2(value["subpath"])) &&
    (!Object.hasOwn(value, "parentID") || sseValue11(value["parentID"])) &&
    (!Object.hasOwn(value, "mode") || sseValue17(value["mode"])) &&
    (!Object.hasOwn(value, "presetCategoryId") || sseValue22(value["presetCategoryId"])) &&
    (!Object.hasOwn(value, "workContract") || sseValue63(value["workContract"])) &&
    (!Object.hasOwn(value, "assistantContract") || sseValue69(value["assistantContract"])) &&
    Object.hasOwn(value, "slug") &&
    sseValue2(value["slug"]) &&
    (!Object.hasOwn(value, "title") || sseValue2(value["title"])) &&
    (!Object.hasOwn(value, "agent") || sseValue2(value["agent"])) &&
    (!Object.hasOwn(value, "model") || sseValue79(value["model"])) &&
    (!Object.hasOwn(value, "modelBindings") || sseValue80(value["modelBindings"])) &&
    (!Object.hasOwn(value, "executionSource") || sseValue93(value["executionSource"])) &&
    (!Object.hasOwn(value, "groupBehavior") || sseValue115(value["groupBehavior"])) &&
    (!Object.hasOwn(value, "controller") || sseValue134(value["controller"])) &&
    (!Object.hasOwn(value, "executorPreference") || sseValue135(value["executorPreference"])) &&
    (!Object.hasOwn(value, "metadata") || sseValue137(value["metadata"])) &&
    (!Object.hasOwn(value, "permissions") || sseValue143(value["permissions"])) &&
    (!Object.hasOwn(value, "consultation") || sseValue162(value["consultation"])) &&
    Object.hasOwn(value, "version") &&
    sseValue2(value["version"])
  )
}

function sseValue164(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue5(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue10(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue163(value["data"])
  )
}

function sseValue165(value: unknown): boolean {
  return value === "session.agent.selected"
}

function sseValue166(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "sessionID") &&
    sseValue11(value["sessionID"]) &&
    Object.hasOwn(value, "agent") &&
    sseValue2(value["agent"]) &&
    (!Object.hasOwn(value, "previous") || sseValue2(value["previous"])) &&
    (!Object.hasOwn(value, "model") || sseValue79(value["model"])) &&
    (!Object.hasOwn(value, "controller") || sseValue118(value["controller"]))
  )
}

function sseValue167(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue165(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue10(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue166(value["data"])
  )
}

function sseValue168(value: unknown): boolean {
  return value === "session.model.selected"
}

function sseValue169(value: unknown): boolean {
  return value === "future"
}

function sseValue170(value: unknown): boolean {
  return value === "current"
}

function sseValue171(value: unknown): boolean {
  return sseValue169(value) || sseValue170(value)
}

function sseValue172(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "sessionID") &&
    sseValue11(value["sessionID"]) &&
    Object.hasOwn(value, "model") &&
    sseValue79(value["model"]) &&
    (!Object.hasOwn(value, "previous") || sseValue79(value["previous"])) &&
    (!Object.hasOwn(value, "apply") || sseValue171(value["apply"])) &&
    (!Object.hasOwn(value, "anchorInputID") || sseValue129(value["anchorInputID"])) &&
    (!Object.hasOwn(value, "sourceRevision") || sseValue2(value["sourceRevision"])) &&
    (!Object.hasOwn(value, "groupBehavior") || sseValue115(value["groupBehavior"]))
  )
}

function sseValue173(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue168(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue10(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue172(value["data"])
  )
}

function sseValue174(value: unknown): boolean {
  return value === "session.model.binding.selected"
}

function sseValue175(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "sessionID") &&
    sseValue11(value["sessionID"]) &&
    Object.hasOwn(value, "providerID") &&
    sseValue2(value["providerID"]) &&
    Object.hasOwn(value, "connection") &&
    sseValue74(value["connection"])
  )
}

function sseValue176(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue174(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue10(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue175(value["data"])
  )
}

function sseValue177(value: unknown): boolean {
  return value === "session.executor.selected"
}

function sseValue178(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "sessionID") &&
    sseValue11(value["sessionID"]) &&
    Object.hasOwn(value, "executorPreference") &&
    sseValue135(value["executorPreference"])
  )
}

function sseValue179(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue177(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue10(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue178(value["data"])
  )
}

function sseValue180(value: unknown): boolean {
  return value === "session.execution_source.selected"
}

function sseValue181(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "sessionID") &&
    sseValue11(value["sessionID"]) &&
    Object.hasOwn(value, "executionSource") &&
    sseValue93(value["executionSource"]) &&
    (!Object.hasOwn(value, "previous") || sseValue93(value["previous"]))
  )
}

function sseValue182(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue180(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue10(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue181(value["data"])
  )
}

function sseValue183(value: unknown): boolean {
  return value === "session.native_binding.recorded"
}

function sseValue184(value: unknown): boolean {
  return typeof value === "number" && Number.isSafeInteger(value)
}

function sseValue185(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "transport") &&
    sseValue2(value["transport"]) &&
    (!Object.hasOwn(value, "sdkVersion") || sseValue2(value["sdkVersion"])) &&
    (!Object.hasOwn(value, "cliVersion") || sseValue2(value["cliVersion"])) &&
    (!Object.hasOwn(value, "handshakeVersion") || sseValue2(value["handshakeVersion"]))
  )
}

function sseValue186(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    (!Object.hasOwn(value, "provider") || sseValue2(value["provider"])) &&
    (!Object.hasOwn(value, "model") || sseValue2(value["model"])) &&
    (!Object.hasOwn(value, "reroutedFromModel") || sseValue2(value["reroutedFromModel"])) &&
    (!Object.hasOwn(value, "accountRef") || sseValue2(value["accountRef"])) &&
    (!Object.hasOwn(value, "cliVersion") || sseValue2(value["cliVersion"])) &&
    (!Object.hasOwn(value, "handshakeVersion") || sseValue2(value["handshakeVersion"]))
  )
}

function sseValue187(value: unknown): boolean {
  return value === "active"
}

function sseValue188(value: unknown): boolean {
  return value === "superseded"
}

function sseValue189(value: unknown): boolean {
  return value === "incompatible"
}

function sseValue190(value: unknown): boolean {
  return value === "deleted"
}

function sseValue191(value: unknown): boolean {
  return value === "unknown"
}

function sseValue192(value: unknown): boolean {
  return sseValue187(value) || sseValue188(value) || sseValue189(value) || sseValue190(value) || sseValue191(value)
}

function sseValue193(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "bindingID") &&
    sseValue2(value["bindingID"]) &&
    Object.hasOwn(value, "sessionID") &&
    sseValue11(value["sessionID"]) &&
    Object.hasOwn(value, "generation") &&
    sseValue184(value["generation"]) &&
    Object.hasOwn(value, "sourceID") &&
    sseValue81(value["sourceID"]) &&
    Object.hasOwn(value, "contributionID") &&
    sseValue2(value["contributionID"]) &&
    (!Object.hasOwn(value, "producer") || sseValue91(value["producer"])) &&
    Object.hasOwn(value, "location") &&
    sseValue10(value["location"]) &&
    Object.hasOwn(value, "connectionKey") &&
    sseValue2(value["connectionKey"]) &&
    (!Object.hasOwn(value, "credentialID") || sseValue2(value["credentialID"])) &&
    Object.hasOwn(value, "nativeID") &&
    sseValue2(value["nativeID"]) &&
    Object.hasOwn(value, "protocolIdentity") &&
    sseValue185(value["protocolIdentity"]) &&
    (!Object.hasOwn(value, "resolvedRuntime") || sseValue186(value["resolvedRuntime"])) &&
    Object.hasOwn(value, "status") &&
    sseValue192(value["status"]) &&
    (!Object.hasOwn(value, "lastExecutionID") || sseValue2(value["lastExecutionID"])) &&
    (!Object.hasOwn(value, "lastTurnID") || sseValue2(value["lastTurnID"])) &&
    Object.hasOwn(value, "createdAt") &&
    sseValue1(value["createdAt"]) &&
    Object.hasOwn(value, "updatedAt") &&
    sseValue1(value["updatedAt"])
  )
}

function sseValue194(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "sessionID") &&
    sseValue11(value["sessionID"]) &&
    Object.hasOwn(value, "binding") &&
    sseValue193(value["binding"])
  )
}

function sseValue195(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue183(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue10(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue194(value["data"])
  )
}

function sseValue196(value: unknown): boolean {
  return value === "session.handoff_receipt.recorded"
}

function sseValue197(value: unknown): boolean {
  return value === "native_resume"
}

function sseValue198(value: unknown): boolean {
  return value === "native_inject"
}

function sseValue199(value: unknown): boolean {
  return value === "inline_handoff"
}

function sseValue200(value: unknown): boolean {
  return value === "fresh_session"
}

function sseValue201(value: unknown): boolean {
  return sseValue197(value) || sseValue198(value) || sseValue199(value) || sseValue200(value)
}

function sseValue202(value: unknown): boolean {
  return value === "sent"
}

function sseValue203(value: unknown): boolean {
  return value === "accepted"
}

function sseValue204(value: unknown): boolean {
  return value === "failed"
}

function sseValue205(value: unknown): boolean {
  return sseValue202(value) || sseValue203(value) || sseValue191(value) || sseValue204(value)
}

function sseValue206(value: unknown): boolean {
  return isSseArray(value) && value.length >= 0 && value.slice(0).every(sseValue2)
}

function sseValue207(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "kind") &&
    sseValue2(value["kind"]) &&
    Object.hasOwn(value, "reason") &&
    sseValue2(value["reason"]) &&
    (!Object.hasOwn(value, "count") || sseValue184(value["count"])) &&
    (!Object.hasOwn(value, "ids") || sseValue206(value["ids"]))
  )
}

function sseValue208(value: unknown): boolean {
  return isSseArray(value) && value.length >= 0 && value.slice(0).every(sseValue207)
}

function sseValue209(value: unknown): boolean {
  return value === "inline_bytes"
}

function sseValue210(value: unknown): boolean {
  return value === "server_path"
}

function sseValue211(value: unknown): boolean {
  return value === "remote_upload"
}

function sseValue212(value: unknown): boolean {
  return value === "omitted"
}

function sseValue213(value: unknown): boolean {
  return sseValue209(value) || sseValue210(value) || sseValue211(value) || sseValue212(value)
}

function sseValue214(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    (!Object.hasOwn(value, "name") || sseValue2(value["name"])) &&
    Object.hasOwn(value, "mode") &&
    sseValue213(value["mode"]) &&
    Object.hasOwn(value, "delivered") &&
    sseValue37(value["delivered"]) &&
    (!Object.hasOwn(value, "reason") || sseValue2(value["reason"]))
  )
}

function sseValue215(value: unknown): boolean {
  return isSseArray(value) && value.length >= 0 && value.slice(0).every(sseValue214)
}

function sseValue216(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "receiptID") &&
    sseValue2(value["receiptID"]) &&
    Object.hasOwn(value, "sessionID") &&
    sseValue11(value["sessionID"]) &&
    Object.hasOwn(value, "bindingID") &&
    sseValue2(value["bindingID"]) &&
    Object.hasOwn(value, "generation") &&
    sseValue184(value["generation"]) &&
    Object.hasOwn(value, "executionID") &&
    sseValue2(value["executionID"]) &&
    Object.hasOwn(value, "strategy") &&
    sseValue201(value["strategy"]) &&
    Object.hasOwn(value, "status") &&
    sseValue205(value["status"]) &&
    Object.hasOwn(value, "fromMessageSeq") &&
    sseValue184(value["fromMessageSeq"]) &&
    Object.hasOwn(value, "throughMessageSeq") &&
    sseValue184(value["throughMessageSeq"]) &&
    Object.hasOwn(value, "instructionEpoch") &&
    sseValue184(value["instructionEpoch"]) &&
    Object.hasOwn(value, "includedMessageIDs") &&
    sseValue206(value["includedMessageIDs"]) &&
    Object.hasOwn(value, "omissions") &&
    sseValue208(value["omissions"]) &&
    Object.hasOwn(value, "attachments") &&
    sseValue215(value["attachments"]) &&
    (!Object.hasOwn(value, "nativeID") || sseValue2(value["nativeID"])) &&
    (!Object.hasOwn(value, "nativeTurnID") || sseValue2(value["nativeTurnID"])) &&
    Object.hasOwn(value, "createdAt") &&
    sseValue1(value["createdAt"]) &&
    (!Object.hasOwn(value, "settledAt") || sseValue1(value["settledAt"]))
  )
}

function sseValue217(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "sessionID") &&
    sseValue11(value["sessionID"]) &&
    Object.hasOwn(value, "receipt") &&
    sseValue216(value["receipt"])
  )
}

function sseValue218(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue196(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue10(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue217(value["data"])
  )
}

function sseValue219(value: unknown): boolean {
  return value === "session.external_execution.updated"
}

function sseValue220(value: unknown): boolean {
  return value === "admitted"
}

function sseValue221(value: unknown): boolean {
  return value === "starting"
}

function sseValue222(value: unknown): boolean {
  return value === "running"
}

function sseValue223(value: unknown): boolean {
  return value === "waiting_approval"
}

function sseValue224(value: unknown): boolean {
  return value === "completed"
}

function sseValue225(value: unknown): boolean {
  return value === "interrupted"
}

function sseValue226(value: unknown): boolean {
  return (
    sseValue220(value) ||
    sseValue221(value) ||
    sseValue202(value) ||
    sseValue222(value) ||
    sseValue223(value) ||
    sseValue224(value) ||
    sseValue204(value) ||
    sseValue225(value) ||
    sseValue191(value)
  )
}

function sseValue227(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "executionID") &&
    sseValue2(value["executionID"]) &&
    Object.hasOwn(value, "sessionID") &&
    sseValue11(value["sessionID"]) &&
    (!Object.hasOwn(value, "bindingID") || sseValue2(value["bindingID"])) &&
    (!Object.hasOwn(value, "generation") || sseValue184(value["generation"])) &&
    Object.hasOwn(value, "inputID") &&
    sseValue129(value["inputID"]) &&
    Object.hasOwn(value, "sourceID") &&
    sseValue81(value["sourceID"]) &&
    Object.hasOwn(value, "contributionID") &&
    sseValue2(value["contributionID"]) &&
    (!Object.hasOwn(value, "producer") || sseValue91(value["producer"])) &&
    Object.hasOwn(value, "requestedSelection") &&
    sseValue93(value["requestedSelection"]) &&
    (!Object.hasOwn(value, "resolvedRuntime") || sseValue186(value["resolvedRuntime"])) &&
    Object.hasOwn(value, "phase") &&
    sseValue226(value["phase"]) &&
    (!Object.hasOwn(value, "nativeID") || sseValue2(value["nativeID"])) &&
    (!Object.hasOwn(value, "nativeTurnID") || sseValue2(value["nativeTurnID"])) &&
    (!Object.hasOwn(value, "assistantMessageID") || sseValue129(value["assistantMessageID"])) &&
    (!Object.hasOwn(value, "errorCode") || sseValue2(value["errorCode"])) &&
    (!Object.hasOwn(value, "errorMessage") || sseValue2(value["errorMessage"])) &&
    (!Object.hasOwn(value, "recoveryReason") || sseValue2(value["recoveryReason"])) &&
    Object.hasOwn(value, "createdAt") &&
    sseValue1(value["createdAt"]) &&
    Object.hasOwn(value, "updatedAt") &&
    sseValue1(value["updatedAt"])
  )
}

function sseValue228(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "sessionID") &&
    sseValue11(value["sessionID"]) &&
    Object.hasOwn(value, "execution") &&
    sseValue227(value["execution"])
  )
}

function sseValue229(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue219(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue10(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue228(value["data"])
  )
}

function sseValue230(value: unknown): boolean {
  return value === "session.external_message.started"
}

function sseValue231(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue2(value["id"]) &&
    Object.hasOwn(value, "providerID") &&
    sseValue2(value["providerID"]) &&
    (!Object.hasOwn(value, "variant") || sseValue2(value["variant"]))
  )
}

function sseValue232(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "sourceID") &&
    sseValue81(value["sourceID"]) &&
    Object.hasOwn(value, "contributionID") &&
    sseValue2(value["contributionID"]) &&
    Object.hasOwn(value, "executionID") &&
    sseValue2(value["executionID"]) &&
    (!Object.hasOwn(value, "bindingID") || sseValue2(value["bindingID"])) &&
    (!Object.hasOwn(value, "generation") || sseValue184(value["generation"])) &&
    (!Object.hasOwn(value, "nativeID") || sseValue2(value["nativeID"])) &&
    (!Object.hasOwn(value, "nativeTurnID") || sseValue2(value["nativeTurnID"])) &&
    (!Object.hasOwn(value, "requestedModel") || sseValue2(value["requestedModel"])) &&
    (!Object.hasOwn(value, "resolvedRuntime") || sseValue186(value["resolvedRuntime"])) &&
    (!Object.hasOwn(value, "handoffStrategy") || sseValue201(value["handoffStrategy"])) &&
    (!Object.hasOwn(value, "handoffReceiptID") || sseValue2(value["handoffReceiptID"]))
  )
}

function sseValue233(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "sessionID") &&
    sseValue11(value["sessionID"]) &&
    Object.hasOwn(value, "messageID") &&
    sseValue129(value["messageID"]) &&
    Object.hasOwn(value, "executionID") &&
    sseValue2(value["executionID"]) &&
    Object.hasOwn(value, "agent") &&
    sseValue2(value["agent"]) &&
    Object.hasOwn(value, "model") &&
    sseValue231(value["model"]) &&
    Object.hasOwn(value, "executionMeta") &&
    sseValue232(value["executionMeta"])
  )
}

function sseValue234(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue230(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue10(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue233(value["data"])
  )
}

function sseValue235(value: unknown): boolean {
  return value === "session.external_message.recorded"
}

function sseValue236(value: unknown): boolean {
  return value === "text"
}

function sseValue237(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "type") &&
    sseValue236(value["type"]) &&
    Object.hasOwn(value, "text") &&
    sseValue2(value["text"]) &&
    (!Object.hasOwn(value, "state") || sseValue4(value["state"]))
  )
}

function sseValue238(value: unknown): boolean {
  return value === "reasoning"
}

function sseValue239(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "completed") || sseValue1(value["completed"]))
  )
}

function sseValue240(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "type") &&
    sseValue238(value["type"]) &&
    Object.hasOwn(value, "text") &&
    sseValue2(value["text"]) &&
    (!Object.hasOwn(value, "state") || sseValue4(value["state"])) &&
    (!Object.hasOwn(value, "time") || sseValue239(value["time"]))
  )
}

function sseValue241(value: unknown): boolean {
  return value === "streaming"
}

function sseValue242(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "status") &&
    sseValue241(value["status"]) &&
    Object.hasOwn(value, "input") &&
    sseValue2(value["input"])
  )
}

function sseValue243(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "status") &&
    sseValue222(value["status"]) &&
    Object.hasOwn(value, "input") &&
    sseValue4(value["input"]) &&
    Object.hasOwn(value, "metadata") &&
    sseValue137(value["metadata"])
  )
}

function sseValue244(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "type") &&
    sseValue236(value["type"]) &&
    Object.hasOwn(value, "text") &&
    sseValue2(value["text"])
  )
}

function sseValue245(value: unknown): boolean {
  return value === "file"
}

function sseValue246(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "type") &&
    sseValue245(value["type"]) &&
    Object.hasOwn(value, "uri") &&
    sseValue2(value["uri"]) &&
    Object.hasOwn(value, "mime") &&
    sseValue2(value["mime"]) &&
    (!Object.hasOwn(value, "name") || sseValue30(value["name"]))
  )
}

function sseValue247(value: unknown): boolean {
  return sseValue244(value) || sseValue246(value)
}

function sseValue248(value: unknown): boolean {
  return isSseArray(value) && value.length >= 1 && sseValue247(value[0]) && value.slice(1).every(sseValue247)
}

function sseValue249(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "status") &&
    sseValue224(value["status"]) &&
    Object.hasOwn(value, "input") &&
    sseValue4(value["input"]) &&
    Object.hasOwn(value, "content") &&
    sseValue248(value["content"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue137(value["metadata"]))
  )
}

function sseValue250(value: unknown): boolean {
  return value === "error"
}

function sseValue251(value: unknown): boolean {
  return (
    typeof value === "number" &&
    Number.isSafeInteger(value) &&
    typeof value === "number" &&
    value >= 100 &&
    value <= 599
  )
}

function sseValue252(value: unknown): boolean {
  return isSseRecord(value) && Object.hasOwn(value, "body") && sseValue2(value["body"])
}

function sseValue253(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "type") &&
    sseValue2(value["type"]) &&
    Object.hasOwn(value, "message") &&
    sseValue2(value["message"]) &&
    (!Object.hasOwn(value, "status") || sseValue251(value["status"])) &&
    (!Object.hasOwn(value, "response") || sseValue252(value["response"]))
  )
}

function sseValue254(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "status") &&
    sseValue250(value["status"]) &&
    Object.hasOwn(value, "input") &&
    sseValue4(value["input"]) &&
    Object.hasOwn(value, "error") &&
    sseValue253(value["error"]) &&
    (!Object.hasOwn(value, "content") || sseValue248(value["content"])) &&
    (!Object.hasOwn(value, "metadata") || sseValue137(value["metadata"]))
  )
}

function sseValue255(value: unknown): boolean {
  return sseValue242(value) || sseValue243(value) || sseValue249(value) || sseValue254(value)
}

function sseValue256(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "ran") || sseValue1(value["ran"])) &&
    (!Object.hasOwn(value, "completed") || sseValue1(value["completed"]))
  )
}

function sseValue257(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "type") &&
    sseValue120(value["type"]) &&
    Object.hasOwn(value, "id") &&
    sseValue2(value["id"]) &&
    Object.hasOwn(value, "name") &&
    sseValue2(value["name"]) &&
    (!Object.hasOwn(value, "executed") || sseValue37(value["executed"])) &&
    (!Object.hasOwn(value, "providerState") || sseValue4(value["providerState"])) &&
    (!Object.hasOwn(value, "providerResultState") || sseValue4(value["providerResultState"])) &&
    Object.hasOwn(value, "state") &&
    sseValue255(value["state"]) &&
    Object.hasOwn(value, "time") &&
    sseValue256(value["time"])
  )
}

function sseValue258(value: unknown): boolean {
  return sseValue237(value) || sseValue240(value) || sseValue257(value)
}

function sseValue259(value: unknown): boolean {
  return isSseArray(value) && value.length >= 0 && value.slice(0).every(sseValue258)
}

function sseValue260(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "read") &&
    sseValue1(value["read"]) &&
    Object.hasOwn(value, "write") &&
    sseValue1(value["write"])
  )
}

function sseValue261(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "input") &&
    sseValue1(value["input"]) &&
    Object.hasOwn(value, "output") &&
    sseValue1(value["output"]) &&
    Object.hasOwn(value, "reasoning") &&
    sseValue1(value["reasoning"]) &&
    Object.hasOwn(value, "cache") &&
    sseValue260(value["cache"])
  )
}

function sseValue262(value: unknown): boolean {
  return typeof value === "string" && typeof value === "string" && new RegExp("^top_[A-Za-z0-9_-]+$", "").test(value)
}

function sseValue263(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "sourceSessionID") &&
    sseValue11(value["sourceSessionID"]) &&
    Object.hasOwn(value, "operationID") &&
    sseValue262(value["operationID"])
  )
}

function sseValue264(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "anchorInputID") &&
    sseValue129(value["anchorInputID"]) &&
    (!Object.hasOwn(value, "operationRef") || sseValue263(value["operationRef"]))
  )
}

function sseValue265(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "sessionID") &&
    sseValue11(value["sessionID"]) &&
    Object.hasOwn(value, "messageID") &&
    sseValue129(value["messageID"]) &&
    Object.hasOwn(value, "executionID") &&
    sseValue2(value["executionID"]) &&
    Object.hasOwn(value, "agent") &&
    sseValue2(value["agent"]) &&
    Object.hasOwn(value, "model") &&
    sseValue231(value["model"]) &&
    Object.hasOwn(value, "executionMeta") &&
    sseValue232(value["executionMeta"]) &&
    Object.hasOwn(value, "content") &&
    sseValue259(value["content"]) &&
    (!Object.hasOwn(value, "cost") || sseValue1(value["cost"])) &&
    (!Object.hasOwn(value, "tokens") || sseValue261(value["tokens"])) &&
    (!Object.hasOwn(value, "error") || sseValue253(value["error"])) &&
    (!Object.hasOwn(value, "completed") || sseValue1(value["completed"])) &&
    (!Object.hasOwn(value, "needsContinuation") || sseValue37(value["needsContinuation"])) &&
    (!Object.hasOwn(value, "inputMembership") || sseValue264(value["inputMembership"]))
  )
}

function sseValue266(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue235(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue10(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue265(value["data"])
  )
}

function sseValue267(value: unknown): boolean {
  return value === "session.moved"
}

function sseValue268(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "sessionID") &&
    sseValue11(value["sessionID"]) &&
    Object.hasOwn(value, "location") &&
    sseValue10(value["location"]) &&
    Object.hasOwn(value, "projectID") &&
    sseValue2(value["projectID"]) &&
    (!Object.hasOwn(value, "subpath") || sseValue2(value["subpath"]))
  )
}

function sseValue269(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue267(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue10(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue268(value["data"])
  )
}

function sseValue270(value: unknown): boolean {
  return value === "session.renamed"
}

function sseValue271(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "sessionID") &&
    sseValue11(value["sessionID"]) &&
    Object.hasOwn(value, "title") &&
    sseValue2(value["title"])
  )
}

function sseValue272(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue270(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue10(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue271(value["data"])
  )
}

function sseValue273(value: unknown): boolean {
  return value === "session.metadata.updated"
}

function sseValue274(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "sessionID") &&
    sseValue11(value["sessionID"]) &&
    Object.hasOwn(value, "metadata") &&
    sseValue137(value["metadata"])
  )
}

function sseValue275(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue273(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue10(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue274(value["data"])
  )
}

function sseValue276(value: unknown): boolean {
  return value === "session.permissions"
}

function sseValue277(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "sessionID") &&
    sseValue11(value["sessionID"]) &&
    Object.hasOwn(value, "permissions") &&
    sseValue143(value["permissions"])
  )
}

function sseValue278(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue276(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue10(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue277(value["data"])
  )
}

function sseValue279(value: unknown): boolean {
  return value === "session.viewed"
}

function sseValue280(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "sessionID") &&
    sseValue11(value["sessionID"]) &&
    Object.hasOwn(value, "idle") &&
    sseValue1(value["idle"])
  )
}

function sseValue281(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue279(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue10(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue280(value["data"])
  )
}

function sseValue282(value: unknown): boolean {
  return value === "session.deleted"
}

function sseValue283(value: unknown): boolean {
  return value === 2
}

function sseValue284(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "aggregateID") &&
    sseValue2(value["aggregateID"]) &&
    Object.hasOwn(value, "seq") &&
    sseValue6(value["seq"]) &&
    Object.hasOwn(value, "version") &&
    sseValue283(value["version"])
  )
}

function sseValue285(value: unknown): boolean {
  return isSseRecord(value) && Object.hasOwn(value, "sessionID") && sseValue11(value["sessionID"])
}

function sseValue286(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue282(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue284(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue10(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue285(value["data"])
  )
}

function sseValue287(value: unknown): boolean {
  return value === "session.forked"
}

function sseValue288(value: unknown): boolean {
  return (
    typeof value === "string" &&
    typeof value === "string" &&
    new RegExp("^[a-z0-9][a-z0-9._-]*\\/[a-z0-9][a-z0-9._/-]*$", "u").test(value)
  )
}

function sseValue289(value: unknown): boolean {
  return typeof value === "string" && typeof value === "string" && new RegExp("^[a-f0-9]{64}$", "u").test(value)
}

function sseValue290(value: unknown): boolean {
  return isSseRecord(value) && Object.entries(value).every(([key, item]) => !sseValue288(key) || sseValue289(item))
}

function sseValue291(value: unknown): boolean {
  return typeof value === "string" && typeof value === "string" && new RegExp("^[a-z0-9][a-z0-9._-]*$", "u").test(value)
}

function sseValue292(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "key") &&
    sseValue291(value["key"]) &&
    Object.hasOwn(value, "value") &&
    sseValue136(value["value"]) &&
    Object.hasOwn(value, "removed") &&
    sseValue37(value["removed"])
  )
}

function sseValue293(value: unknown): boolean {
  return isSseArray(value) && value.length >= 0 && value.slice(0).every(sseValue292)
}

function sseValue294(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "sessionID") &&
    sseValue11(value["sessionID"]) &&
    Object.hasOwn(value, "parentID") &&
    sseValue11(value["parentID"]) &&
    Object.hasOwn(value, "boundary") &&
    sseValue148(value["boundary"]) &&
    (!Object.hasOwn(value, "child") || sseValue37(value["child"])) &&
    (!Object.hasOwn(value, "agent") || sseValue2(value["agent"])) &&
    (!Object.hasOwn(value, "instructions") || sseValue290(value["instructions"])) &&
    (!Object.hasOwn(value, "controller") || sseValue134(value["controller"])) &&
    (!Object.hasOwn(value, "model") || sseValue79(value["model"])) &&
    (!Object.hasOwn(value, "groupBehavior") || sseValue115(value["groupBehavior"])) &&
    (!Object.hasOwn(value, "executorPreference") || sseValue135(value["executorPreference"])) &&
    (!Object.hasOwn(value, "instructionEntries") || sseValue293(value["instructionEntries"])) &&
    (!Object.hasOwn(value, "presetCategoryId") || sseValue22(value["presetCategoryId"])) &&
    (!Object.hasOwn(value, "workContract") || sseValue63(value["workContract"])) &&
    (!Object.hasOwn(value, "assistantContract") || sseValue69(value["assistantContract"]))
  )
}

function sseValue295(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue287(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue284(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue10(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue294(value["data"])
  )
}

function sseValue296(value: unknown): boolean {
  return value === "session.inbox.delivered"
}

function sseValue297(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "model") &&
    sseValue79(value["model"]) &&
    (!Object.hasOwn(value, "selectionRevision") || sseValue6(value["selectionRevision"])) &&
    (!Object.hasOwn(value, "sourceRevision") || sseValue2(value["sourceRevision"]))
  )
}

function sseValue298(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "sessionID") &&
    sseValue11(value["sessionID"]) &&
    Object.hasOwn(value, "inboxID") &&
    sseValue129(value["inboxID"]) &&
    (!Object.hasOwn(value, "selection") || sseValue297(value["selection"])) &&
    (!Object.hasOwn(value, "membership") || sseValue264(value["membership"])) &&
    (!Object.hasOwn(value, "correctionSourceVersion") || sseValue7(value["correctionSourceVersion"]))
  )
}

function sseValue299(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue296(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue10(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue298(value["data"])
  )
}

function sseValue300(value: unknown): boolean {
  return value === "session.inbox.enqueued"
}

function sseValue301(value: unknown): boolean {
  return value === "user"
}

function sseValue302(value: unknown): boolean {
  return isSseArray(value) && value.length >= 0 && value.slice(0).every(sseValue159)
}

function sseValue303(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "name") &&
    sseValue2(value["name"]) &&
    (!Object.hasOwn(value, "mention") || sseValue158(value["mention"]))
  )
}

function sseValue304(value: unknown): boolean {
  return isSseArray(value) && value.length >= 0 && value.slice(0).every(sseValue303)
}

function sseValue305(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue2(value["id"]) &&
    Object.hasOwn(value, "name") &&
    sseValue2(value["name"]) &&
    (!Object.hasOwn(value, "text") || sseValue2(value["text"])) &&
    (!Object.hasOwn(value, "mention") || sseValue158(value["mention"]))
  )
}

function sseValue306(value: unknown): boolean {
  return isSseArray(value) && value.length >= 0 && value.slice(0).every(sseValue305)
}

function sseValue307(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "text") &&
    sseValue2(value["text"]) &&
    (!Object.hasOwn(value, "context") || sseValue206(value["context"])) &&
    (!Object.hasOwn(value, "files") || sseValue302(value["files"])) &&
    (!Object.hasOwn(value, "agents") || sseValue304(value["agents"])) &&
    (!Object.hasOwn(value, "skills") || sseValue306(value["skills"])) &&
    (!Object.hasOwn(value, "executionSource") || sseValue93(value["executionSource"])) &&
    (!Object.hasOwn(value, "selection") || sseValue297(value["selection"])) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"]))
  )
}

function sseValue308(value: unknown): boolean {
  return value === "steer"
}

function sseValue309(value: unknown): boolean {
  return value === "queue"
}

function sseValue310(value: unknown): boolean {
  return sseValue308(value) || sseValue309(value)
}

function sseValue311(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "type") &&
    sseValue301(value["type"]) &&
    Object.hasOwn(value, "payload") &&
    sseValue307(value["payload"]) &&
    Object.hasOwn(value, "delivery") &&
    sseValue310(value["delivery"])
  )
}

function sseValue312(value: unknown): boolean {
  return value === "synthetic"
}

function sseValue313(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "text") &&
    sseValue2(value["text"]) &&
    (!Object.hasOwn(value, "description") || sseValue2(value["description"])) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"]))
  )
}

function sseValue314(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "type") &&
    sseValue312(value["type"]) &&
    Object.hasOwn(value, "payload") &&
    sseValue313(value["payload"]) &&
    Object.hasOwn(value, "delivery") &&
    sseValue310(value["delivery"])
  )
}

function sseValue315(value: unknown): boolean {
  return value === "compaction"
}

function sseValue316(value: unknown): boolean {
  return isSseRecord(value) && (!Object.hasOwn(value, "selection") || sseValue297(value["selection"]))
}

function sseValue317(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "type") &&
    sseValue315(value["type"]) &&
    Object.hasOwn(value, "payload") &&
    sseValue316(value["payload"]) &&
    Object.hasOwn(value, "delivery") &&
    sseValue310(value["delivery"])
  )
}

function sseValue318(value: unknown): boolean {
  return value === "move"
}

function sseValue319(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "location") &&
    sseValue10(value["location"]) &&
    Object.hasOwn(value, "projectID") &&
    sseValue2(value["projectID"]) &&
    (!Object.hasOwn(value, "subpath") || sseValue2(value["subpath"]))
  )
}

function sseValue320(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "type") &&
    sseValue318(value["type"]) &&
    Object.hasOwn(value, "payload") &&
    sseValue319(value["payload"]) &&
    Object.hasOwn(value, "delivery") &&
    sseValue310(value["delivery"])
  )
}

function sseValue321(value: unknown): boolean {
  return sseValue311(value) || sseValue314(value) || sseValue317(value) || sseValue320(value)
}

function sseValue322(value: unknown): boolean {
  return typeof value === "string" && typeof value === "string" && new RegExp("^com_[A-Za-z0-9_-]+$", "").test(value)
}

function sseValue323(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "type") &&
    sseValue301(value["type"]) &&
    Object.hasOwn(value, "sessionID") &&
    sseValue11(value["sessionID"])
  )
}

function sseValue324(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "type") &&
    sseValue120(value["type"]) &&
    Object.hasOwn(value, "sessionID") &&
    sseValue11(value["sessionID"]) &&
    Object.hasOwn(value, "agent") &&
    sseValue2(value["agent"]) &&
    Object.hasOwn(value, "messageID") &&
    sseValue129(value["messageID"]) &&
    Object.hasOwn(value, "id") &&
    sseValue2(value["id"])
  )
}

function sseValue325(value: unknown): boolean {
  return value === "system"
}

function sseValue326(value: unknown): boolean {
  return value === "task_operation"
}

function sseValue327(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "type") &&
    sseValue326(value["type"]) &&
    Object.hasOwn(value, "operation") &&
    sseValue263(value["operation"])
  )
}

function sseValue328(value: unknown): boolean {
  return value === "goal_round"
}

function sseValue329(value: unknown): boolean {
  return typeof value === "string" && typeof value === "string" && value.startsWith("gol_")
}

function sseValue330(value: unknown): boolean {
  return typeof value === "number" && Number.isSafeInteger(value) && typeof value === "number" && value > 0
}

function sseValue331(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "goalID") &&
    sseValue329(value["goalID"]) &&
    Object.hasOwn(value, "sessionID") &&
    sseValue11(value["sessionID"]) &&
    Object.hasOwn(value, "revision") &&
    sseValue330(value["revision"]) &&
    Object.hasOwn(value, "roundID") &&
    sseValue2(value["roundID"]) &&
    Object.hasOwn(value, "inputID") &&
    sseValue129(value["inputID"])
  )
}

function sseValue332(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "type") &&
    sseValue328(value["type"]) &&
    Object.hasOwn(value, "round") &&
    sseValue331(value["round"])
  )
}

function sseValue333(value: unknown): boolean {
  return value === "delegation_delivery"
}

function sseValue334(value: unknown): boolean {
  return (
    typeof value === "string" &&
    typeof value === "string" &&
    new RegExp("^trn_[A-Za-z0-9][A-Za-z0-9_-]*$", "").test(value) &&
    (typeof value === "string" || isSseArray(value) || isSseRecord(value)) &&
    typeof value.length === "number" &&
    value.length <= 128
  )
}

function sseValue335(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "type") &&
    sseValue333(value["type"]) &&
    Object.hasOwn(value, "delegationID") &&
    sseValue125(value["delegationID"]) &&
    Object.hasOwn(value, "participantID") &&
    sseValue126(value["participantID"]) &&
    Object.hasOwn(value, "turnID") &&
    sseValue334(value["turnID"]) &&
    Object.hasOwn(value, "deliveryOrigin") &&
    sseValue2(value["deliveryOrigin"]) &&
    Object.hasOwn(value, "senderParticipantID") &&
    sseValue126(value["senderParticipantID"]) &&
    Object.hasOwn(value, "attempt") &&
    sseValue330(value["attempt"])
  )
}

function sseValue336(value: unknown): boolean {
  return sseValue327(value) || sseValue332(value) || sseValue335(value)
}

function sseValue337(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "type") &&
    sseValue325(value["type"]) &&
    Object.hasOwn(value, "sessionID") &&
    sseValue11(value["sessionID"]) &&
    Object.hasOwn(value, "origin") &&
    sseValue336(value["origin"])
  )
}

function sseValue338(value: unknown): boolean {
  return sseValue323(value) || sseValue324(value) || sseValue337(value)
}

function sseValue339(value: unknown): boolean {
  return value === "reference"
}

function sseValue340(value: unknown): boolean {
  return value === "output"
}

function sseValue341(value: unknown): boolean {
  return value === "full"
}

function sseValue342(value: unknown): boolean {
  return value === "result"
}

function sseValue343(value: unknown): boolean {
  return sseValue236(value) || sseValue339(value) || sseValue340(value) || sseValue341(value) || sseValue342(value)
}

function sseValue344(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "messageID") &&
    sseValue129(value["messageID"]) &&
    Object.hasOwn(value, "id") &&
    sseValue2(value["id"])
  )
}

function sseValue345(value: unknown): boolean {
  return value === "summary"
}

function sseValue346(value: unknown): boolean {
  return value === "summary_partial"
}

function sseValue347(value: unknown): boolean {
  return value === "original"
}

function sseValue348(value: unknown): boolean {
  return sseValue345(value) || sseValue346(value) || sseValue347(value)
}

function sseValue349(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "sessionID") &&
    sseValue11(value["sessionID"]) &&
    Object.hasOwn(value, "scope") &&
    sseValue343(value["scope"]) &&
    (!Object.hasOwn(value, "result_source") || sseValue344(value["result_source"])) &&
    (!Object.hasOwn(value, "basis") || sseValue348(value["basis"]))
  )
}

function sseValue350(value: unknown): boolean {
  return typeof value === "string" && typeof value === "string" && new RegExp("^[a-f0-9]{64}$", "").test(value)
}

function sseValue351(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "sessionID") &&
    sseValue11(value["sessionID"]) &&
    Object.hasOwn(value, "inputID") &&
    sseValue129(value["inputID"]) &&
    Object.hasOwn(value, "digest") &&
    sseValue350(value["digest"])
  )
}

function sseValue352(value: unknown): boolean {
  return sseValue309(value) || sseValue308(value)
}

function sseValue353(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue322(value["id"]) &&
    Object.hasOwn(value, "actor") &&
    sseValue338(value["actor"]) &&
    Object.hasOwn(value, "contentSource") &&
    sseValue349(value["contentSource"]) &&
    Object.hasOwn(value, "targetSessionID") &&
    sseValue11(value["targetSessionID"]) &&
    (!Object.hasOwn(value, "replyTo") || sseValue322(value["replyTo"])) &&
    Object.hasOwn(value, "body") &&
    sseValue351(value["body"]) &&
    Object.hasOwn(value, "requestDigest") &&
    sseValue350(value["requestDigest"]) &&
    Object.hasOwn(value, "delivery") &&
    sseValue352(value["delivery"]) &&
    Object.hasOwn(value, "trigger") &&
    sseValue37(value["trigger"]) &&
    Object.hasOwn(value, "createdAt") &&
    sseValue1(value["createdAt"])
  )
}

function sseValue354(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "sourceSessionID") &&
    sseValue11(value["sourceSessionID"]) &&
    Object.hasOwn(value, "firstMessageID") &&
    sseValue129(value["firstMessageID"])
  )
}

function sseValue355(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "sessionID") &&
    sseValue11(value["sessionID"]) &&
    Object.hasOwn(value, "inboxID") &&
    sseValue129(value["inboxID"]) &&
    Object.hasOwn(value, "item") &&
    sseValue321(value["item"]) &&
    (!Object.hasOwn(value, "operation") || sseValue263(value["operation"])) &&
    (!Object.hasOwn(value, "communication") || sseValue353(value["communication"])) &&
    (!Object.hasOwn(value, "consultation") || sseValue354(value["consultation"]))
  )
}

function sseValue356(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue300(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue10(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue355(value["data"])
  )
}

function sseValue357(value: unknown): boolean {
  return value === "session.inbox.cancelled"
}

function sseValue358(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "sessionID") &&
    sseValue11(value["sessionID"]) &&
    Object.hasOwn(value, "inboxID") &&
    sseValue129(value["inboxID"])
  )
}

function sseValue359(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue357(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue10(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue358(value["data"])
  )
}

function sseValue360(value: unknown): boolean {
  return value === "session.inbox.delivery.changed"
}

function sseValue361(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "sessionID") &&
    sseValue11(value["sessionID"]) &&
    Object.hasOwn(value, "inboxID") &&
    sseValue129(value["inboxID"]) &&
    Object.hasOwn(value, "delivery") &&
    sseValue310(value["delivery"])
  )
}

function sseValue362(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue360(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue10(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue361(value["data"])
  )
}

function sseValue363(value: unknown): boolean {
  return value === "session.execution.started"
}

function sseValue364(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue363(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue10(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue285(value["data"])
  )
}

function sseValue365(value: unknown): boolean {
  return value === "session.execution.succeeded"
}

function sseValue366(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "sessionID") &&
    sseValue11(value["sessionID"]) &&
    (!Object.hasOwn(value, "resultAnchorInputID") || sseValue129(value["resultAnchorInputID"]))
  )
}

function sseValue367(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue365(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue10(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue366(value["data"])
  )
}

function sseValue368(value: unknown): boolean {
  return value === "session.execution.failed"
}

function sseValue369(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "sessionID") &&
    sseValue11(value["sessionID"]) &&
    Object.hasOwn(value, "error") &&
    sseValue253(value["error"]) &&
    (!Object.hasOwn(value, "resultAnchorInputID") || sseValue129(value["resultAnchorInputID"]))
  )
}

function sseValue370(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue368(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue10(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue369(value["data"])
  )
}

function sseValue371(value: unknown): boolean {
  return value === "session.execution.interrupted"
}

function sseValue372(value: unknown): boolean {
  return value === "shutdown"
}

function sseValue373(value: unknown): boolean {
  return value === "inactivity"
}

function sseValue374(value: unknown): boolean {
  return sseValue301(value) || sseValue372(value) || sseValue188(value) || sseValue373(value)
}

function sseValue375(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "sessionID") &&
    sseValue11(value["sessionID"]) &&
    Object.hasOwn(value, "reason") &&
    sseValue374(value["reason"]) &&
    (!Object.hasOwn(value, "resultAnchorInputID") || sseValue129(value["resultAnchorInputID"]))
  )
}

function sseValue376(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue371(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue10(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue375(value["data"])
  )
}

function sseValue377(value: unknown): boolean {
  return value === "session.instructions.updated"
}

function sseValue378(value: unknown): boolean {
  return value === "removed"
}

function sseValue379(value: unknown): boolean {
  return sseValue289(value) || sseValue378(value)
}

function sseValue380(value: unknown): boolean {
  return isSseRecord(value) && Object.entries(value).every(([key, item]) => !sseValue2(key) || sseValue379(item))
}

function sseValue381(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "sessionID") &&
    sseValue11(value["sessionID"]) &&
    Object.hasOwn(value, "delta") &&
    sseValue380(value["delta"]) &&
    (!Object.hasOwn(value, "text") || sseValue2(value["text"]))
  )
}

function sseValue382(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue377(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue284(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue10(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue381(value["data"])
  )
}

function sseValue383(value: unknown): boolean {
  return value === "session.synthetic"
}

function sseValue384(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "sessionID") &&
    sseValue11(value["sessionID"]) &&
    Object.hasOwn(value, "text") &&
    sseValue2(value["text"]) &&
    (!Object.hasOwn(value, "description") || sseValue2(value["description"])) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"]))
  )
}

function sseValue385(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue383(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue10(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue384(value["data"])
  )
}

function sseValue386(value: unknown): boolean {
  return value === "session.skill.activated"
}

function sseValue387(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "sessionID") &&
    sseValue11(value["sessionID"]) &&
    Object.hasOwn(value, "id") &&
    sseValue2(value["id"]) &&
    Object.hasOwn(value, "name") &&
    sseValue2(value["name"]) &&
    Object.hasOwn(value, "text") &&
    sseValue2(value["text"])
  )
}

function sseValue388(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue386(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue10(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue387(value["data"])
  )
}

function sseValue389(value: unknown): boolean {
  return value === "session.shell.started"
}

function sseValue390(value: unknown): boolean {
  return typeof value === "string" && typeof value === "string" && value.startsWith("sh_")
}

function sseValue391(value: unknown): boolean {
  return value === "exited"
}

function sseValue392(value: unknown): boolean {
  return value === "timeout"
}

function sseValue393(value: unknown): boolean {
  return value === "killed"
}

function sseValue394(value: unknown): boolean {
  return sseValue222(value) || sseValue391(value) || sseValue392(value) || sseValue393(value)
}

function sseValue395(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "started") &&
    sseValue1(value["started"]) &&
    (!Object.hasOwn(value, "completed") || sseValue1(value["completed"]))
  )
}

function sseValue396(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue390(value["id"]) &&
    Object.hasOwn(value, "status") &&
    sseValue394(value["status"]) &&
    Object.hasOwn(value, "command") &&
    sseValue2(value["command"]) &&
    Object.hasOwn(value, "cwd") &&
    sseValue2(value["cwd"]) &&
    Object.hasOwn(value, "shell") &&
    sseValue2(value["shell"]) &&
    Object.hasOwn(value, "file") &&
    sseValue2(value["file"]) &&
    (!Object.hasOwn(value, "pid") || sseValue6(value["pid"])) &&
    (!Object.hasOwn(value, "exit") || sseValue1(value["exit"])) &&
    (!Object.hasOwn(value, "signal") || sseValue2(value["signal"])) &&
    Object.hasOwn(value, "metadata") &&
    sseValue4(value["metadata"]) &&
    Object.hasOwn(value, "time") &&
    sseValue395(value["time"])
  )
}

function sseValue397(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "sessionID") &&
    sseValue11(value["sessionID"]) &&
    Object.hasOwn(value, "shell") &&
    sseValue396(value["shell"])
  )
}

function sseValue398(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue389(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue10(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue397(value["data"])
  )
}

function sseValue399(value: unknown): boolean {
  return value === "session.shell.ended"
}

function sseValue400(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "output") &&
    sseValue2(value["output"]) &&
    Object.hasOwn(value, "cursor") &&
    sseValue6(value["cursor"]) &&
    Object.hasOwn(value, "size") &&
    sseValue6(value["size"]) &&
    Object.hasOwn(value, "truncated") &&
    sseValue37(value["truncated"])
  )
}

function sseValue401(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "sessionID") &&
    sseValue11(value["sessionID"]) &&
    Object.hasOwn(value, "shell") &&
    sseValue396(value["shell"]) &&
    Object.hasOwn(value, "output") &&
    sseValue400(value["output"])
  )
}

function sseValue402(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue399(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue10(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue401(value["data"])
  )
}

function sseValue403(value: unknown): boolean {
  return value === "session.attempt.started"
}

function sseValue404(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "providerID") &&
    sseValue2(value["providerID"]) &&
    Object.hasOwn(value, "provider") &&
    sseValue2(value["provider"]) &&
    Object.hasOwn(value, "modelID") &&
    sseValue2(value["modelID"]) &&
    Object.hasOwn(value, "route") &&
    sseValue2(value["route"]) &&
    Object.hasOwn(value, "protocol") &&
    sseValue2(value["protocol"]) &&
    Object.hasOwn(value, "endpoint") &&
    sseValue2(value["endpoint"]) &&
    (!Object.hasOwn(value, "connection") || sseValue74(value["connection"])) &&
    (!Object.hasOwn(value, "sourceRevision") || sseValue2(value["sourceRevision"])) &&
    (!Object.hasOwn(value, "deployment") || sseValue2(value["deployment"]))
  )
}

function sseValue405(value: unknown): boolean {
  return isSseRecord(value) && Object.hasOwn(value, "status") && sseValue191(value["status"])
}

function sseValue406(value: unknown): boolean {
  return value === "known"
}

function sseValue407(value: unknown): boolean {
  return sseValue406(value) || sseValue107(value)
}

function sseValue408(value: unknown): boolean {
  return value === "context"
}

function sseValue409(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "type") &&
    sseValue408(value["type"]) &&
    Object.hasOwn(value, "size") &&
    sseValue184(value["size"])
  )
}

function sseValue410(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    (!Object.hasOwn(value, "tier") || sseValue409(value["tier"])) &&
    Object.hasOwn(value, "input") &&
    sseValue1(value["input"]) &&
    Object.hasOwn(value, "output") &&
    sseValue1(value["output"]) &&
    Object.hasOwn(value, "cache") &&
    sseValue260(value["cache"])
  )
}

function sseValue411(value: unknown): boolean {
  return isSseArray(value) && value.length >= 0 && value.slice(0).every(sseValue410)
}

function sseValue412(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "status") &&
    sseValue407(value["status"]) &&
    Object.hasOwn(value, "prices") &&
    sseValue411(value["prices"]) &&
    (!Object.hasOwn(value, "observedAt") || sseValue1(value["observedAt"])) &&
    (!Object.hasOwn(value, "source") || sseValue2(value["source"])) &&
    (!Object.hasOwn(value, "validFrom") || sseValue1(value["validFrom"])) &&
    (!Object.hasOwn(value, "validUntil") || sseValue1(value["validUntil"]))
  )
}

function sseValue413(value: unknown): boolean {
  return sseValue405(value) || sseValue412(value)
}

function sseValue414(value: unknown): boolean {
  return value === "live"
}

function sseValue415(value: unknown): boolean {
  return value === "public"
}

function sseValue416(value: unknown): boolean {
  return value === "seed"
}

function sseValue417(value: unknown): boolean {
  return value === "runtime-default"
}

function sseValue418(value: unknown): boolean {
  return (
    sseValue301(value) ||
    sseValue414(value) ||
    sseValue415(value) ||
    sseValue416(value) ||
    sseValue417(value) ||
    sseValue191(value)
  )
}

function sseValue419(value: unknown): boolean {
  return value === "unsupported"
}

function sseValue420(value: unknown): boolean {
  return sseValue406(value) || sseValue191(value) || sseValue419(value) || sseValue250(value)
}

function sseValue421(value: unknown): boolean {
  return value === "authentication"
}

function sseValue422(value: unknown): boolean {
  return value === "rate-limit"
}

function sseValue423(value: unknown): boolean {
  return value === "transport"
}

function sseValue424(value: unknown): boolean {
  return value === "invalid-output"
}

function sseValue425(value: unknown): boolean {
  return sseValue419(value) || sseValue421(value) || sseValue422(value) || sseValue423(value) || sseValue424(value)
}

function sseValue426(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    (!Object.hasOwn(value, "balance") || sseValue1(value["balance"])) &&
    (!Object.hasOwn(value, "unlimited") || sseValue37(value["unlimited"])) &&
    (!Object.hasOwn(value, "expiresAt") || sseValue1(value["expiresAt"]))
  )
}

function sseValue427(value: unknown): boolean {
  return value === "account"
}

function sseValue428(value: unknown): boolean {
  return value === "model"
}

function sseValue429(value: unknown): boolean {
  return sseValue427(value) || sseValue428(value)
}

function sseValue430(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue2(value["id"]) &&
    Object.hasOwn(value, "unit") &&
    sseValue2(value["unit"]) &&
    Object.hasOwn(value, "scope") &&
    sseValue429(value["scope"]) &&
    (!Object.hasOwn(value, "modelIDs") || sseValue206(value["modelIDs"])) &&
    (!Object.hasOwn(value, "usedRatio") || sseValue1(value["usedRatio"])) &&
    (!Object.hasOwn(value, "total") || sseValue1(value["total"])) &&
    (!Object.hasOwn(value, "remaining") || sseValue1(value["remaining"])) &&
    (!Object.hasOwn(value, "unlimited") || sseValue37(value["unlimited"])) &&
    (!Object.hasOwn(value, "resetAt") || sseValue1(value["resetAt"])) &&
    (!Object.hasOwn(value, "spanMs") || sseValue1(value["spanMs"]))
  )
}

function sseValue431(value: unknown): boolean {
  return isSseArray(value) && value.length >= 0 && value.slice(0).every(sseValue430)
}

function sseValue432(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "status") &&
    sseValue420(value["status"]) &&
    Object.hasOwn(value, "source") &&
    sseValue2(value["source"]) &&
    (!Object.hasOwn(value, "connection") || sseValue74(value["connection"])) &&
    (!Object.hasOwn(value, "observedAt") || sseValue1(value["observedAt"])) &&
    (!Object.hasOwn(value, "freshUntil") || sseValue1(value["freshUntil"])) &&
    (!Object.hasOwn(value, "reason") || sseValue425(value["reason"])) &&
    (!Object.hasOwn(value, "plan") || sseValue2(value["plan"])) &&
    (!Object.hasOwn(value, "allowed") || sseValue37(value["allowed"])) &&
    (!Object.hasOwn(value, "freeModel") || sseValue37(value["freeModel"])) &&
    (!Object.hasOwn(value, "freePlan") || sseValue37(value["freePlan"])) &&
    (!Object.hasOwn(value, "credits") || sseValue426(value["credits"])) &&
    Object.hasOwn(value, "windows") &&
    sseValue431(value["windows"])
  )
}

function sseValue433(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "goalID") &&
    sseValue329(value["goalID"]) &&
    Object.hasOwn(value, "sessionID") &&
    sseValue11(value["sessionID"]) &&
    Object.hasOwn(value, "attemptID") &&
    sseValue2(value["attemptID"])
  )
}

function sseValue434(value: unknown): boolean {
  return isSseArray(value) && value.length >= 0 && value.slice(0).every(sseValue433)
}

function sseValue435(value: unknown): boolean {
  return value === "initial"
}

function sseValue436(value: unknown): boolean {
  return value === "retry"
}

function sseValue437(value: unknown): boolean {
  return value === "fallback"
}

function sseValue438(value: unknown): boolean {
  return value === "continuation"
}

function sseValue439(value: unknown): boolean {
  return sseValue435(value) || sseValue436(value) || sseValue437(value) || sseValue438(value)
}

function sseValue440(value: unknown): boolean {
  return value === "InvalidRequest"
}

function sseValue441(value: unknown): boolean {
  return value === "UnsupportedOperation"
}

function sseValue442(value: unknown): boolean {
  return value === "NoRoute"
}

function sseValue443(value: unknown): boolean {
  return value === "Authentication"
}

function sseValue444(value: unknown): boolean {
  return value === "RateLimit"
}

function sseValue445(value: unknown): boolean {
  return value === "QuotaExceeded"
}

function sseValue446(value: unknown): boolean {
  return value === "ContentPolicy"
}

function sseValue447(value: unknown): boolean {
  return value === "ProviderInternal"
}

function sseValue448(value: unknown): boolean {
  return value === "Transport"
}

function sseValue449(value: unknown): boolean {
  return value === "InvalidProviderOutput"
}

function sseValue450(value: unknown): boolean {
  return value === "UnknownProvider"
}

function sseValue451(value: unknown): boolean {
  return value === "Timeout"
}

function sseValue452(value: unknown): boolean {
  return (
    sseValue440(value) ||
    sseValue441(value) ||
    sseValue442(value) ||
    sseValue443(value) ||
    sseValue444(value) ||
    sseValue445(value) ||
    sseValue446(value) ||
    sseValue447(value) ||
    sseValue448(value) ||
    sseValue449(value) ||
    sseValue450(value) ||
    sseValue451(value)
  )
}

function sseValue453(value: unknown): boolean {
  return value === "context-overflow"
}

function sseValue454(value: unknown): boolean {
  return value === "payload-too-large"
}

function sseValue455(value: unknown): boolean {
  return value === "model-not-found"
}

function sseValue456(value: unknown): boolean {
  return value === "incomplete-stream"
}

function sseValue457(value: unknown): boolean {
  return sseValue453(value) || sseValue454(value) || sseValue455(value) || sseValue456(value)
}

function sseValue458(value: unknown): boolean {
  return value === "http"
}

function sseValue459(value: unknown): boolean {
  return value === "websocket"
}

function sseValue460(value: unknown): boolean {
  return sseValue458(value) || sseValue459(value)
}

function sseValue461(value: unknown): boolean {
  return value === "request"
}

function sseValue462(value: unknown): boolean {
  return value === "read"
}

function sseValue463(value: unknown): boolean {
  return value === "write"
}

function sseValue464(value: unknown): boolean {
  return sseValue461(value) || sseValue462(value) || sseValue463(value)
}

function sseValue465(value: unknown): boolean {
  return value === "prepare"
}

function sseValue466(value: unknown): boolean {
  return value === "connect"
}

function sseValue467(value: unknown): boolean {
  return value === "send"
}

function sseValue468(value: unknown): boolean {
  return value === "receive"
}

function sseValue469(value: unknown): boolean {
  return value === "decode"
}

function sseValue470(value: unknown): boolean {
  return value === "complete"
}

function sseValue471(value: unknown): boolean {
  return value === "close"
}

function sseValue472(value: unknown): boolean {
  return (
    sseValue465(value) ||
    sseValue309(value) ||
    sseValue466(value) ||
    sseValue467(value) ||
    sseValue468(value) ||
    sseValue469(value) ||
    sseValue470(value) ||
    sseValue437(value) ||
    sseValue471(value)
  )
}

function sseValue473(value: unknown): boolean {
  return value === "not-sent"
}

function sseValue474(value: unknown): boolean {
  return value === "rejected"
}

function sseValue475(value: unknown): boolean {
  return value === "ambiguous"
}

function sseValue476(value: unknown): boolean {
  return sseValue473(value) || sseValue474(value) || sseValue475(value) || sseValue203(value) || sseValue191(value)
}

function sseValue477(value: unknown): boolean {
  return value === "retry-connect"
}

function sseValue478(value: unknown): boolean {
  return value === "retry-full"
}

function sseValue479(value: unknown): boolean {
  return value === "rotate-and-retry-full"
}

function sseValue480(value: unknown): boolean {
  return value === "fallback-http"
}

function sseValue481(value: unknown): boolean {
  return value === "fail"
}

function sseValue482(value: unknown): boolean {
  return sseValue477(value) || sseValue478(value) || sseValue479(value) || sseValue480(value) || sseValue481(value)
}

function sseValue483(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "reason") &&
    sseValue452(value["reason"]) &&
    (!Object.hasOwn(value, "classification") || sseValue457(value["classification"])) &&
    (!Object.hasOwn(value, "status") || sseValue251(value["status"])) &&
    (!Object.hasOwn(value, "transport") || sseValue460(value["transport"])) &&
    (!Object.hasOwn(value, "operation") || sseValue464(value["operation"])) &&
    (!Object.hasOwn(value, "phase") || sseValue472(value["phase"])) &&
    (!Object.hasOwn(value, "delivery") || sseValue476(value["delivery"])) &&
    (!Object.hasOwn(value, "recovery") || sseValue482(value["recovery"]))
  )
}

function sseValue484(value: unknown): boolean {
  return value === "messages"
}

function sseValue485(value: unknown): boolean {
  return value === "builtinTools"
}

function sseValue486(value: unknown): boolean {
  return value === "skills"
}

function sseValue487(value: unknown): boolean {
  return value === "rules"
}

function sseValue488(value: unknown): boolean {
  return value === "subagents"
}

function sseValue489(value: unknown): boolean {
  return value === "plugins"
}

function sseValue490(value: unknown): boolean {
  return value === "mcpTools"
}

function sseValue491(value: unknown): boolean {
  return value === "other"
}

function sseValue492(value: unknown): boolean {
  return (
    sseValue484(value) ||
    sseValue325(value) ||
    sseValue485(value) ||
    sseValue486(value) ||
    sseValue487(value) ||
    sseValue488(value) ||
    sseValue489(value) ||
    sseValue490(value) ||
    sseValue491(value)
  )
}

function sseValue493(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "label") &&
    sseValue2(value["label"]) &&
    (!Object.hasOwn(value, "kind") || sseValue2(value["kind"])) &&
    Object.hasOwn(value, "estimatedTokens") &&
    sseValue6(value["estimatedTokens"])
  )
}

function sseValue494(value: unknown): boolean {
  return isSseArray(value) && value.length >= 0 && value.slice(0).every(sseValue493)
}

function sseValue495(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "category") &&
    sseValue492(value["category"]) &&
    Object.hasOwn(value, "estimatedTokens") &&
    sseValue6(value["estimatedTokens"]) &&
    Object.hasOwn(value, "itemCount") &&
    sseValue6(value["itemCount"]) &&
    (!Object.hasOwn(value, "items") || sseValue494(value["items"])) &&
    (!Object.hasOwn(value, "truncated") || sseValue37(value["truncated"]))
  )
}

function sseValue496(value: unknown): boolean {
  return isSseArray(value) && value.length >= 0 && value.slice(0).every(sseValue495)
}

function sseValue497(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "categories") &&
    sseValue496(value["categories"]) &&
    (!Object.hasOwn(value, "hasOpaqueWindow") || sseValue37(value["hasOpaqueWindow"])) &&
    (!Object.hasOwn(value, "hasMedia") || sseValue37(value["hasMedia"])) &&
    (!Object.hasOwn(value, "hookModified") || sseValue37(value["hookModified"]))
  )
}

function sseValue498(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "sessionID") &&
    sseValue11(value["sessionID"]) &&
    Object.hasOwn(value, "assistantMessageID") &&
    sseValue129(value["assistantMessageID"]) &&
    Object.hasOwn(value, "ordinal") &&
    sseValue6(value["ordinal"]) &&
    Object.hasOwn(value, "attemptID") &&
    sseValue2(value["attemptID"]) &&
    Object.hasOwn(value, "agent") &&
    sseValue2(value["agent"]) &&
    Object.hasOwn(value, "selection") &&
    sseValue79(value["selection"]) &&
    (!Object.hasOwn(value, "behaviorDigest") || sseValue2(value["behaviorDigest"])) &&
    (!Object.hasOwn(value, "groupMemberIndex") || sseValue6(value["groupMemberIndex"])) &&
    Object.hasOwn(value, "model") &&
    sseValue231(value["model"]) &&
    Object.hasOwn(value, "apiModelID") &&
    sseValue2(value["apiModelID"]) &&
    (!Object.hasOwn(value, "connection") || sseValue74(value["connection"])) &&
    (!Object.hasOwn(value, "connectionAlias") || sseValue2(value["connectionAlias"])) &&
    (!Object.hasOwn(value, "sourceRevision") || sseValue2(value["sourceRevision"])) &&
    (!Object.hasOwn(value, "selectionRevision") || sseValue6(value["selectionRevision"])) &&
    (!Object.hasOwn(value, "step") || sseValue330(value["step"])) &&
    (!Object.hasOwn(value, "logicalStepID") || sseValue129(value["logicalStepID"])) &&
    (!Object.hasOwn(value, "resultAnchorInputID") || sseValue129(value["resultAnchorInputID"])) &&
    (!Object.hasOwn(value, "preparedDeployment") || sseValue404(value["preparedDeployment"])) &&
    Object.hasOwn(value, "quote") &&
    sseValue413(value["quote"]) &&
    (!Object.hasOwn(value, "quoteOrigin") || sseValue418(value["quoteOrigin"])) &&
    (!Object.hasOwn(value, "quota") || sseValue432(value["quota"])) &&
    Object.hasOwn(value, "goalRefs") &&
    sseValue434(value["goalRefs"]) &&
    Object.hasOwn(value, "transition") &&
    sseValue439(value["transition"]) &&
    (!Object.hasOwn(value, "reason") || sseValue483(value["reason"])) &&
    (!Object.hasOwn(value, "inputEstimate") || sseValue497(value["inputEstimate"])) &&
    Object.hasOwn(value, "started") &&
    sseValue6(value["started"])
  )
}

function sseValue499(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue403(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue10(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue498(value["data"])
  )
}

function sseValue500(value: unknown): boolean {
  return value === "session.attempt.observed"
}

function sseValue501(value: unknown): boolean {
  return value === true
}

function sseValue502(value: unknown): boolean {
  return value === "response-headers"
}

function sseValue503(value: unknown): boolean {
  return value === "response-stream"
}

function sseValue504(value: unknown): boolean {
  return value === "route-trace"
}

function sseValue505(value: unknown): boolean {
  return sseValue502(value) || sseValue503(value) || sseValue504(value)
}

function sseValue506(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "source") &&
    sseValue505(value["source"]) &&
    (!Object.hasOwn(value, "provider") || sseValue2(value["provider"])) &&
    (!Object.hasOwn(value, "model") || sseValue2(value["model"])) &&
    (!Object.hasOwn(value, "session") || sseValue2(value["session"])) &&
    (!Object.hasOwn(value, "attempt") || sseValue2(value["attempt"])) &&
    (!Object.hasOwn(value, "routeID") || sseValue2(value["routeID"]))
  )
}

function sseValue507(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "observedAt") &&
    sseValue6(value["observedAt"]) &&
    (!Object.hasOwn(value, "deployment") || sseValue404(value["deployment"])) &&
    (!Object.hasOwn(value, "transport") || sseValue460(value["transport"])) &&
    (!Object.hasOwn(value, "delivery") || sseValue476(value["delivery"])) &&
    (!Object.hasOwn(value, "outputStarted") || sseValue501(value["outputStarted"])) &&
    (!Object.hasOwn(value, "firstOutputAt") || sseValue6(value["firstOutputAt"])) &&
    (!Object.hasOwn(value, "firstTokenAt") || sseValue6(value["firstTokenAt"])) &&
    (!Object.hasOwn(value, "requestBodyModified") || sseValue501(value["requestBodyModified"])) &&
    (!Object.hasOwn(value, "requestBodyPreservesInput") || sseValue501(value["requestBodyPreservesInput"])) &&
    (!Object.hasOwn(value, "gatewayReport") || sseValue506(value["gatewayReport"]))
  )
}

function sseValue508(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "sessionID") &&
    sseValue11(value["sessionID"]) &&
    Object.hasOwn(value, "assistantMessageID") &&
    sseValue129(value["assistantMessageID"]) &&
    Object.hasOwn(value, "ordinal") &&
    sseValue6(value["ordinal"]) &&
    Object.hasOwn(value, "observation") &&
    sseValue507(value["observation"])
  )
}

function sseValue509(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue500(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue10(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue508(value["data"])
  )
}

function sseValue510(value: unknown): boolean {
  return value === "session.attempt.ended"
}

function sseValue511(value: unknown): boolean {
  return value === "cancelled"
}

function sseValue512(value: unknown): boolean {
  return sseValue224(value) || sseValue204(value) || sseValue511(value) || sseValue225(value)
}

function sseValue513(value: unknown): boolean {
  return value === "stop"
}

function sseValue514(value: unknown): boolean {
  return value === "length"
}

function sseValue515(value: unknown): boolean {
  return value === "tool-calls"
}

function sseValue516(value: unknown): boolean {
  return value === "content-filter"
}

function sseValue517(value: unknown): boolean {
  return (
    sseValue513(value) ||
    sseValue514(value) ||
    sseValue515(value) ||
    sseValue516(value) ||
    sseValue250(value) ||
    sseValue191(value)
  )
}

function sseValue518(value: unknown): boolean {
  return value === "single-iteration"
}

function sseValue519(value: unknown): boolean {
  return value === "multi-iteration"
}

function sseValue520(value: unknown): boolean {
  return sseValue518(value) || sseValue519(value) || sseValue191(value)
}

function sseValue521(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    (!Object.hasOwn(value, "scope") || sseValue520(value["scope"])) &&
    (!Object.hasOwn(value, "inputMeasured") || sseValue37(value["inputMeasured"])) &&
    (!Object.hasOwn(value, "outputMeasured") || sseValue37(value["outputMeasured"])) &&
    (!Object.hasOwn(value, "finalInputTokens") || sseValue6(value["finalInputTokens"])) &&
    (!Object.hasOwn(value, "finalOutputTokens") || sseValue6(value["finalOutputTokens"]))
  )
}

function sseValue522(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "ordinal") &&
    sseValue6(value["ordinal"]) &&
    (!Object.hasOwn(value, "correlationID") || sseValue2(value["correlationID"])) &&
    (!Object.hasOwn(value, "provider") || sseValue2(value["provider"])) &&
    (!Object.hasOwn(value, "model") || sseValue2(value["model"])) &&
    (!Object.hasOwn(value, "account") || sseValue2(value["account"])) &&
    (!Object.hasOwn(value, "endpoint") || sseValue2(value["endpoint"])) &&
    (!Object.hasOwn(value, "status") || sseValue251(value["status"])) &&
    (!Object.hasOwn(value, "durationMs") || sseValue6(value["durationMs"])) &&
    (!Object.hasOwn(value, "usage") || sseValue261(value["usage"])) &&
    (!Object.hasOwn(value, "quote") || sseValue413(value["quote"])) &&
    (!Object.hasOwn(value, "cost") || sseValue1(value["cost"])) &&
    (!Object.hasOwn(value, "error") || sseValue2(value["error"]))
  )
}

function sseValue523(value: unknown): boolean {
  return isSseArray(value) && value.length >= 0 && value.slice(0).every(sseValue522)
}

function sseValue524(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "status") &&
    sseValue512(value["status"]) &&
    Object.hasOwn(value, "ended") &&
    sseValue6(value["ended"]) &&
    (!Object.hasOwn(value, "providerEndedAt") || sseValue6(value["providerEndedAt"])) &&
    Object.hasOwn(value, "outputStarted") &&
    sseValue37(value["outputStarted"]) &&
    (!Object.hasOwn(value, "finish") || sseValue517(value["finish"])) &&
    (!Object.hasOwn(value, "rawFinish") || sseValue2(value["rawFinish"])) &&
    (!Object.hasOwn(value, "usage") || sseValue261(value["usage"])) &&
    (!Object.hasOwn(value, "window") || sseValue521(value["window"])) &&
    (!Object.hasOwn(value, "cost") || sseValue1(value["cost"])) &&
    (!Object.hasOwn(value, "gatewayAttempts") || sseValue523(value["gatewayAttempts"])) &&
    (!Object.hasOwn(value, "failure") || sseValue483(value["failure"])) &&
    (!Object.hasOwn(value, "delivery") || sseValue476(value["delivery"]))
  )
}

function sseValue525(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "sessionID") &&
    sseValue11(value["sessionID"]) &&
    Object.hasOwn(value, "assistantMessageID") &&
    sseValue129(value["assistantMessageID"]) &&
    Object.hasOwn(value, "ordinal") &&
    sseValue6(value["ordinal"]) &&
    Object.hasOwn(value, "terminal") &&
    sseValue524(value["terminal"])
  )
}

function sseValue526(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue510(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue10(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue525(value["data"])
  )
}

function sseValue527(value: unknown): boolean {
  return value === "session.step.started"
}

function sseValue528(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "sessionID") &&
    sseValue11(value["sessionID"]) &&
    Object.hasOwn(value, "assistantMessageID") &&
    sseValue129(value["assistantMessageID"]) &&
    Object.hasOwn(value, "agent") &&
    sseValue2(value["agent"]) &&
    Object.hasOwn(value, "model") &&
    sseValue231(value["model"]) &&
    (!Object.hasOwn(value, "snapshot") || sseValue2(value["snapshot"])) &&
    Object.hasOwn(value, "started") &&
    sseValue6(value["started"])
  )
}

function sseValue529(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue527(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue10(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue528(value["data"])
  )
}

function sseValue530(value: unknown): boolean {
  return value === "session.step.streamed"
}

function sseValue531(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "sessionID") &&
    sseValue11(value["sessionID"]) &&
    Object.hasOwn(value, "assistantMessageID") &&
    sseValue129(value["assistantMessageID"])
  )
}

function sseValue532(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue530(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue10(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue531(value["data"])
  )
}

function sseValue533(value: unknown): boolean {
  return value === "session.step.ended"
}

function sseValue534(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "sessionID") &&
    sseValue11(value["sessionID"]) &&
    Object.hasOwn(value, "assistantMessageID") &&
    sseValue129(value["assistantMessageID"]) &&
    (!Object.hasOwn(value, "needsContinuation") || sseValue37(value["needsContinuation"])) &&
    Object.hasOwn(value, "finish") &&
    sseValue517(value["finish"]) &&
    (!Object.hasOwn(value, "rawFinish") || sseValue2(value["rawFinish"])) &&
    (!Object.hasOwn(value, "providerState") || sseValue4(value["providerState"])) &&
    Object.hasOwn(value, "cost") &&
    sseValue1(value["cost"]) &&
    Object.hasOwn(value, "tokens") &&
    sseValue261(value["tokens"]) &&
    (!Object.hasOwn(value, "unknownPriceAttempts") || sseValue6(value["unknownPriceAttempts"])) &&
    (!Object.hasOwn(value, "missingUsageAttempts") || sseValue6(value["missingUsageAttempts"])) &&
    (!Object.hasOwn(value, "snapshot") || sseValue2(value["snapshot"])) &&
    (!Object.hasOwn(value, "files") || sseValue206(value["files"]))
  )
}

function sseValue535(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue533(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue10(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue534(value["data"])
  )
}

function sseValue536(value: unknown): boolean {
  return value === "session.step.completed"
}

function sseValue537(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "sessionID") &&
    sseValue11(value["sessionID"]) &&
    Object.hasOwn(value, "assistantMessageID") &&
    sseValue129(value["assistantMessageID"]) &&
    (!Object.hasOwn(value, "resultAnchorInputID") || sseValue129(value["resultAnchorInputID"]))
  )
}

function sseValue538(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue536(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue10(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue537(value["data"])
  )
}

function sseValue539(value: unknown): boolean {
  return value === "session.step.failed"
}

function sseValue540(value: unknown): boolean {
  return sseValue516(value)
}

function sseValue541(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "sessionID") &&
    sseValue11(value["sessionID"]) &&
    Object.hasOwn(value, "assistantMessageID") &&
    sseValue129(value["assistantMessageID"]) &&
    Object.hasOwn(value, "error") &&
    sseValue253(value["error"]) &&
    (!Object.hasOwn(value, "finish") || sseValue540(value["finish"])) &&
    (!Object.hasOwn(value, "rawFinish") || sseValue2(value["rawFinish"])) &&
    (!Object.hasOwn(value, "providerState") || sseValue4(value["providerState"])) &&
    (!Object.hasOwn(value, "cost") || sseValue1(value["cost"])) &&
    (!Object.hasOwn(value, "tokens") || sseValue261(value["tokens"])) &&
    (!Object.hasOwn(value, "unknownPriceAttempts") || sseValue6(value["unknownPriceAttempts"])) &&
    (!Object.hasOwn(value, "missingUsageAttempts") || sseValue6(value["missingUsageAttempts"])) &&
    (!Object.hasOwn(value, "snapshot") || sseValue2(value["snapshot"])) &&
    (!Object.hasOwn(value, "files") || sseValue206(value["files"]))
  )
}

function sseValue542(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue539(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue10(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue541(value["data"])
  )
}

function sseValue543(value: unknown): boolean {
  return value === "session.text.started"
}

function sseValue544(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "sessionID") &&
    sseValue11(value["sessionID"]) &&
    Object.hasOwn(value, "assistantMessageID") &&
    sseValue129(value["assistantMessageID"]) &&
    Object.hasOwn(value, "ordinal") &&
    sseValue6(value["ordinal"])
  )
}

function sseValue545(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue543(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue10(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue544(value["data"])
  )
}

function sseValue546(value: unknown): boolean {
  return value === "session.text.ended"
}

function sseValue547(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "sessionID") &&
    sseValue11(value["sessionID"]) &&
    Object.hasOwn(value, "assistantMessageID") &&
    sseValue129(value["assistantMessageID"]) &&
    Object.hasOwn(value, "ordinal") &&
    sseValue6(value["ordinal"]) &&
    Object.hasOwn(value, "text") &&
    sseValue2(value["text"]) &&
    (!Object.hasOwn(value, "state") || sseValue4(value["state"]))
  )
}

function sseValue548(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue546(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue10(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue547(value["data"])
  )
}

function sseValue549(value: unknown): boolean {
  return value === "session.reasoning.started"
}

function sseValue550(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "sessionID") &&
    sseValue11(value["sessionID"]) &&
    Object.hasOwn(value, "assistantMessageID") &&
    sseValue129(value["assistantMessageID"]) &&
    Object.hasOwn(value, "ordinal") &&
    sseValue6(value["ordinal"]) &&
    (!Object.hasOwn(value, "state") || sseValue4(value["state"]))
  )
}

function sseValue551(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue549(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue10(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue550(value["data"])
  )
}

function sseValue552(value: unknown): boolean {
  return value === "session.reasoning.ended"
}

function sseValue553(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue552(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue10(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue547(value["data"])
  )
}

function sseValue554(value: unknown): boolean {
  return value === "session.tool.input.started"
}

function sseValue555(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "sessionID") &&
    sseValue11(value["sessionID"]) &&
    Object.hasOwn(value, "assistantMessageID") &&
    sseValue129(value["assistantMessageID"]) &&
    Object.hasOwn(value, "id") &&
    sseValue2(value["id"]) &&
    Object.hasOwn(value, "name") &&
    sseValue2(value["name"])
  )
}

function sseValue556(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue554(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue10(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue555(value["data"])
  )
}

function sseValue557(value: unknown): boolean {
  return value === "session.tool.input.ended"
}

function sseValue558(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "sessionID") &&
    sseValue11(value["sessionID"]) &&
    Object.hasOwn(value, "assistantMessageID") &&
    sseValue129(value["assistantMessageID"]) &&
    Object.hasOwn(value, "id") &&
    sseValue2(value["id"]) &&
    Object.hasOwn(value, "text") &&
    sseValue2(value["text"])
  )
}

function sseValue559(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue557(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue10(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue558(value["data"])
  )
}

function sseValue560(value: unknown): boolean {
  return value === "session.tool.called"
}

function sseValue561(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "sessionID") &&
    sseValue11(value["sessionID"]) &&
    Object.hasOwn(value, "assistantMessageID") &&
    sseValue129(value["assistantMessageID"]) &&
    Object.hasOwn(value, "id") &&
    sseValue2(value["id"]) &&
    Object.hasOwn(value, "input") &&
    sseValue4(value["input"]) &&
    Object.hasOwn(value, "executed") &&
    sseValue37(value["executed"]) &&
    (!Object.hasOwn(value, "state") || sseValue4(value["state"]))
  )
}

function sseValue562(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue560(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue10(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue561(value["data"])
  )
}

function sseValue563(value: unknown): boolean {
  return value === "session.tool.success"
}

function sseValue564(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "sessionID") &&
    sseValue11(value["sessionID"]) &&
    Object.hasOwn(value, "assistantMessageID") &&
    sseValue129(value["assistantMessageID"]) &&
    Object.hasOwn(value, "id") &&
    sseValue2(value["id"]) &&
    Object.hasOwn(value, "content") &&
    sseValue248(value["content"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue137(value["metadata"])) &&
    Object.hasOwn(value, "executed") &&
    sseValue37(value["executed"]) &&
    (!Object.hasOwn(value, "resultState") || sseValue4(value["resultState"]))
  )
}

function sseValue565(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue563(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue284(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue10(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue564(value["data"])
  )
}

function sseValue566(value: unknown): boolean {
  return value === "session.tool.failed"
}

function sseValue567(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "sessionID") &&
    sseValue11(value["sessionID"]) &&
    Object.hasOwn(value, "assistantMessageID") &&
    sseValue129(value["assistantMessageID"]) &&
    Object.hasOwn(value, "id") &&
    sseValue2(value["id"]) &&
    Object.hasOwn(value, "error") &&
    sseValue253(value["error"]) &&
    (!Object.hasOwn(value, "content") || sseValue248(value["content"])) &&
    (!Object.hasOwn(value, "metadata") || sseValue137(value["metadata"])) &&
    Object.hasOwn(value, "executed") &&
    sseValue37(value["executed"]) &&
    (!Object.hasOwn(value, "resultState") || sseValue4(value["resultState"]))
  )
}

function sseValue568(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue566(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue284(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue10(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue567(value["data"])
  )
}

function sseValue569(value: unknown): boolean {
  return value === "session.retry.scheduled"
}

function sseValue570(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "sessionID") &&
    sseValue11(value["sessionID"]) &&
    Object.hasOwn(value, "assistantMessageID") &&
    sseValue129(value["assistantMessageID"]) &&
    Object.hasOwn(value, "attempt") &&
    sseValue330(value["attempt"]) &&
    Object.hasOwn(value, "at") &&
    sseValue6(value["at"]) &&
    Object.hasOwn(value, "error") &&
    sseValue253(value["error"])
  )
}

function sseValue571(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue569(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue10(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue570(value["data"])
  )
}

function sseValue572(value: unknown): boolean {
  return value === "session.compaction.started"
}

function sseValue573(value: unknown): boolean {
  return value === "auto"
}

function sseValue574(value: unknown): boolean {
  return value === "manual"
}

function sseValue575(value: unknown): boolean {
  return sseValue573(value) || sseValue574(value)
}

function sseValue576(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "sessionID") &&
    sseValue11(value["sessionID"]) &&
    Object.hasOwn(value, "reason") &&
    sseValue575(value["reason"]) &&
    Object.hasOwn(value, "recent") &&
    sseValue2(value["recent"]) &&
    (!Object.hasOwn(value, "inputID") || sseValue129(value["inputID"]))
  )
}

function sseValue577(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue572(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue10(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue576(value["data"])
  )
}

function sseValue578(value: unknown): boolean {
  return value === "session.compaction.ended"
}

function sseValue579(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "version") &&
    sseValue7(value["version"]) &&
    Object.hasOwn(value, "provenance") &&
    sseValue404(value["provenance"]) &&
    Object.hasOwn(value, "messages") &&
    sseValue136(value["messages"])
  )
}

function sseValue580(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "sessionID") &&
    sseValue11(value["sessionID"]) &&
    Object.hasOwn(value, "reason") &&
    sseValue575(value["reason"]) &&
    (!Object.hasOwn(value, "model") || sseValue231(value["model"])) &&
    (!Object.hasOwn(value, "providerState") || sseValue4(value["providerState"])) &&
    (!Object.hasOwn(value, "providerContext") || sseValue579(value["providerContext"])) &&
    Object.hasOwn(value, "text") &&
    sseValue2(value["text"]) &&
    Object.hasOwn(value, "recent") &&
    sseValue2(value["recent"]) &&
    (!Object.hasOwn(value, "cost") || sseValue1(value["cost"])) &&
    (!Object.hasOwn(value, "tokens") || sseValue261(value["tokens"]))
  )
}

function sseValue581(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue578(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue10(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue580(value["data"])
  )
}

function sseValue582(value: unknown): boolean {
  return value === "session.compaction.failed"
}

function sseValue583(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "sessionID") &&
    sseValue11(value["sessionID"]) &&
    Object.hasOwn(value, "reason") &&
    sseValue575(value["reason"]) &&
    Object.hasOwn(value, "error") &&
    sseValue253(value["error"]) &&
    (!Object.hasOwn(value, "inputID") || sseValue129(value["inputID"])) &&
    (!Object.hasOwn(value, "cost") || sseValue1(value["cost"])) &&
    (!Object.hasOwn(value, "tokens") || sseValue261(value["tokens"]))
  )
}

function sseValue584(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue582(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue10(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue583(value["data"])
  )
}

function sseValue585(value: unknown): boolean {
  return value === "session.revert.staged"
}

function sseValue586(value: unknown): boolean {
  return value === "added"
}

function sseValue587(value: unknown): boolean {
  return value === "modified"
}

function sseValue588(value: unknown): boolean {
  return sseValue586(value) || sseValue190(value) || sseValue587(value)
}

function sseValue589(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "file") &&
    sseValue2(value["file"]) &&
    Object.hasOwn(value, "patch") &&
    sseValue2(value["patch"]) &&
    Object.hasOwn(value, "additions") &&
    sseValue6(value["additions"]) &&
    Object.hasOwn(value, "deletions") &&
    sseValue6(value["deletions"]) &&
    Object.hasOwn(value, "status") &&
    sseValue588(value["status"])
  )
}

function sseValue590(value: unknown): boolean {
  return isSseArray(value) && value.length >= 0 && value.slice(0).every(sseValue589)
}

function sseValue591(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "messageID") &&
    sseValue129(value["messageID"]) &&
    (!Object.hasOwn(value, "partID") || sseValue2(value["partID"])) &&
    (!Object.hasOwn(value, "snapshot") || sseValue2(value["snapshot"])) &&
    (!Object.hasOwn(value, "files") || sseValue590(value["files"]))
  )
}

function sseValue592(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "sessionID") &&
    sseValue11(value["sessionID"]) &&
    Object.hasOwn(value, "revert") &&
    sseValue591(value["revert"])
  )
}

function sseValue593(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue585(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue10(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue592(value["data"])
  )
}

function sseValue594(value: unknown): boolean {
  return value === "session.revert.cleared"
}

function sseValue595(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue594(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue10(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue285(value["data"])
  )
}

function sseValue596(value: unknown): boolean {
  return value === "session.revert.committed"
}

function sseValue597(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "sessionID") &&
    sseValue11(value["sessionID"]) &&
    Object.hasOwn(value, "to") &&
    sseValue129(value["to"]) &&
    (!Object.hasOwn(value, "boundarySeq") || sseValue6(value["boundarySeq"]))
  )
}

function sseValue598(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue596(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue10(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue597(value["data"])
  )
}

function sseValue599(value: unknown): boolean {
  return value === "session.next.verify.started"
}

function sseValue600(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "sessionID") &&
    sseValue11(value["sessionID"]) &&
    Object.hasOwn(value, "tool") &&
    sseValue2(value["tool"]) &&
    Object.hasOwn(value, "packageDirectory") &&
    sseValue2(value["packageDirectory"])
  )
}

function sseValue601(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue599(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue10(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue600(value["data"])
  )
}

function sseValue602(value: unknown): boolean {
  return value === "session.next.verify.passed"
}

function sseValue603(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "sessionID") &&
    sseValue11(value["sessionID"]) &&
    Object.hasOwn(value, "tool") &&
    sseValue2(value["tool"]) &&
    Object.hasOwn(value, "packageDirectory") &&
    sseValue2(value["packageDirectory"]) &&
    Object.hasOwn(value, "durationMs") &&
    sseValue1(value["durationMs"])
  )
}

function sseValue604(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue602(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue10(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue603(value["data"])
  )
}

function sseValue605(value: unknown): boolean {
  return value === "session.next.verify.failed"
}

function sseValue606(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "sessionID") &&
    sseValue11(value["sessionID"]) &&
    Object.hasOwn(value, "tool") &&
    sseValue2(value["tool"]) &&
    Object.hasOwn(value, "packageDirectory") &&
    sseValue2(value["packageDirectory"]) &&
    Object.hasOwn(value, "durationMs") &&
    sseValue1(value["durationMs"]) &&
    Object.hasOwn(value, "error") &&
    sseValue2(value["error"])
  )
}

function sseValue607(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue605(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue10(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue606(value["data"])
  )
}

function sseValue608(value: unknown): boolean {
  return value === "session.usage.recorded"
}

function sseValue609(value: unknown): boolean {
  return value === "title"
}

function sseValue610(value: unknown): boolean {
  return sseValue609(value) || sseValue315(value)
}

function sseValue611(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "sessionID") &&
    sseValue11(value["sessionID"]) &&
    Object.hasOwn(value, "source") &&
    sseValue610(value["source"]) &&
    Object.hasOwn(value, "cost") &&
    sseValue1(value["cost"]) &&
    Object.hasOwn(value, "tokens") &&
    sseValue261(value["tokens"])
  )
}

function sseValue612(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue608(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue10(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue611(value["data"])
  )
}

function sseValue613(value: unknown): boolean {
  return value === "session.message.content.updated"
}

function sseValue614(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "sessionID") &&
    sseValue11(value["sessionID"]) &&
    Object.hasOwn(value, "messageID") &&
    sseValue129(value["messageID"]) &&
    Object.hasOwn(value, "content") &&
    sseValue259(value["content"])
  )
}

function sseValue615(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue613(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue10(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue614(value["data"])
  )
}

function sseValue616(value: unknown): boolean {
  return (
    Number(sseValue164(value)) +
      Number(sseValue167(value)) +
      Number(sseValue173(value)) +
      Number(sseValue176(value)) +
      Number(sseValue179(value)) +
      Number(sseValue182(value)) +
      Number(sseValue195(value)) +
      Number(sseValue218(value)) +
      Number(sseValue229(value)) +
      Number(sseValue234(value)) +
      Number(sseValue266(value)) +
      Number(sseValue269(value)) +
      Number(sseValue272(value)) +
      Number(sseValue275(value)) +
      Number(sseValue278(value)) +
      Number(sseValue281(value)) +
      Number(sseValue286(value)) +
      Number(sseValue295(value)) +
      Number(sseValue299(value)) +
      Number(sseValue356(value)) +
      Number(sseValue359(value)) +
      Number(sseValue362(value)) +
      Number(sseValue364(value)) +
      Number(sseValue367(value)) +
      Number(sseValue370(value)) +
      Number(sseValue376(value)) +
      Number(sseValue382(value)) +
      Number(sseValue385(value)) +
      Number(sseValue388(value)) +
      Number(sseValue398(value)) +
      Number(sseValue402(value)) +
      Number(sseValue499(value)) +
      Number(sseValue509(value)) +
      Number(sseValue526(value)) +
      Number(sseValue529(value)) +
      Number(sseValue532(value)) +
      Number(sseValue535(value)) +
      Number(sseValue538(value)) +
      Number(sseValue542(value)) +
      Number(sseValue545(value)) +
      Number(sseValue548(value)) +
      Number(sseValue551(value)) +
      Number(sseValue553(value)) +
      Number(sseValue556(value)) +
      Number(sseValue559(value)) +
      Number(sseValue562(value)) +
      Number(sseValue565(value)) +
      Number(sseValue568(value)) +
      Number(sseValue571(value)) +
      Number(sseValue577(value)) +
      Number(sseValue581(value)) +
      Number(sseValue584(value)) +
      Number(sseValue593(value)) +
      Number(sseValue595(value)) +
      Number(sseValue598(value)) +
      Number(sseValue601(value)) +
      Number(sseValue604(value)) +
      Number(sseValue607(value)) +
      Number(sseValue612(value)) +
      Number(sseValue615(value)) ===
    1
  )
}

function sseValue617(value: unknown): boolean {
  return value === "task.operation.reserved"
}

function sseValue618(value: unknown): boolean {
  return value === "new_root"
}

function sseValue619(value: unknown): boolean {
  return value === "temporary"
}

function sseValue620(value: unknown): boolean {
  return sseValue24(value) || sseValue29(value)
}

function sseValue621(value: unknown): boolean {
  return value === "builtin"
}

function sseValue622(value: unknown): boolean {
  return sseValue66(value) || sseValue67(value) || sseValue34(value)
}

function sseValue623(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "source") &&
    sseValue621(value["source"]) &&
    Object.hasOwn(value, "id") &&
    sseValue622(value["id"]) &&
    (!Object.hasOwn(value, "revision") || sseValue24(value["revision"]))
  )
}

function sseValue624(value: unknown): boolean {
  return value === "asset"
}

function sseValue625(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "kind") &&
    sseValue38(value["kind"]) &&
    Object.hasOwn(value, "relativePath") &&
    sseValue2(value["relativePath"]) &&
    Object.hasOwn(value, "revision") &&
    sseValue24(value["revision"]) &&
    (!Object.hasOwn(value, "target") || sseValue39(value["target"])) &&
    Object.hasOwn(value, "source") &&
    sseValue624(value["source"]) &&
    Object.hasOwn(value, "id") &&
    sseValue2(value["id"])
  )
}

function sseValue626(value: unknown): boolean {
  return sseValue623(value) || sseValue625(value)
}

function sseValue627(value: unknown): boolean {
  return isSseArray(value) && value.length >= 0 && value.slice(0).every(sseValue40)
}

function sseValue628(value: unknown): boolean {
  return sseValue51(value) || sseValue29(value)
}

function sseValue629(value: unknown): boolean {
  return isSseArray(value) && value.length >= 0 && value.slice(0).every(sseValue47)
}

function sseValue630(value: unknown): boolean {
  return isSseArray(value) && value.length >= 0 && value.slice(0).every(sseValue49)
}

function sseValue631(value: unknown): boolean {
  return isSseArray(value) && value.length >= 0 && value.slice(0).every(sseValue53)
}

function sseValue632(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "prompts") &&
    sseValue629(value["prompts"]) &&
    Object.hasOwn(value, "skills") &&
    sseValue630(value["skills"]) &&
    (!Object.hasOwn(value, "commands") || sseValue631(value["commands"]))
  )
}

function sseValue633(value: unknown): boolean {
  return isSseRecord(value) && Object.entries(value).every(([key, item]) => !sseValue2(key) || sseValue632(item))
}

function sseValue634(value: unknown): boolean {
  return value === "native"
}

function sseValue635(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "source") &&
    sseValue619(value["source"]) &&
    (!Object.hasOwn(value, "model") || sseValue79(value["model"])) &&
    (!Object.hasOwn(value, "executionSource") || sseValue93(value["executionSource"])) &&
    (!Object.hasOwn(value, "profilePath") || sseValue30(value["profilePath"])) &&
    (!Object.hasOwn(value, "profileRevision") || sseValue620(value["profileRevision"])) &&
    (!Object.hasOwn(value, "root") || sseValue626(value["root"])) &&
    Object.hasOwn(value, "agents") &&
    sseValue627(value["agents"]) &&
    (!Object.hasOwn(value, "workflow") || sseValue628(value["workflow"])) &&
    Object.hasOwn(value, "bindings") &&
    sseValue633(value["bindings"]) &&
    Object.hasOwn(value, "presentation") &&
    sseValue634(value["presentation"]) &&
    Object.hasOwn(value, "requestedCapabilities") &&
    sseValue206(value["requestedCapabilities"])
  )
}

function sseValue636(value: unknown): boolean {
  return value === "profile"
}

function sseValue637(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "source") &&
    sseValue636(value["source"]) &&
    (!Object.hasOwn(value, "model") || sseValue79(value["model"])) &&
    (!Object.hasOwn(value, "executionSource") || sseValue93(value["executionSource"])) &&
    Object.hasOwn(value, "profilePath") &&
    sseValue2(value["profilePath"]) &&
    Object.hasOwn(value, "profileRevision") &&
    sseValue24(value["profileRevision"])
  )
}

function sseValue638(value: unknown): boolean {
  return sseValue635(value) || sseValue637(value)
}

function sseValue639(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "type") &&
    sseValue618(value["type"]) &&
    Object.hasOwn(value, "mode") &&
    sseValue17(value["mode"]) &&
    (!Object.hasOwn(value, "location") || sseValue10(value["location"])) &&
    (!Object.hasOwn(value, "agent") || sseValue2(value["agent"])) &&
    (!Object.hasOwn(value, "model") || sseValue79(value["model"])) &&
    (!Object.hasOwn(value, "executorPreference") || sseValue135(value["executorPreference"])) &&
    (!Object.hasOwn(value, "composition") || sseValue638(value["composition"])) &&
    (!Object.hasOwn(value, "expectedPlanDigest") || sseValue24(value["expectedPlanDigest"])) &&
    (!Object.hasOwn(value, "title") || sseValue2(value["title"]))
  )
}

function sseValue640(value: unknown): boolean {
  return value === "existing_root"
}

function sseValue641(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "type") &&
    sseValue640(value["type"]) &&
    Object.hasOwn(value, "sessionID") &&
    sseValue11(value["sessionID"])
  )
}

function sseValue642(value: unknown): boolean {
  return sseValue639(value) || sseValue641(value)
}

function sseValue643(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "uri") &&
    sseValue2(value["uri"]) &&
    (!Object.hasOwn(value, "name") || sseValue2(value["name"])) &&
    (!Object.hasOwn(value, "description") || sseValue2(value["description"])) &&
    (!Object.hasOwn(value, "mention") || sseValue158(value["mention"]))
  )
}

function sseValue644(value: unknown): boolean {
  return isSseArray(value) && value.length >= 0 && value.slice(0).every(sseValue643)
}

function sseValue645(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "sourceSessionID") &&
    sseValue11(value["sourceSessionID"]) &&
    Object.hasOwn(value, "boundary") &&
    sseValue148(value["boundary"])
  )
}

function sseValue646(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "kind") &&
    sseValue52(value["kind"]) &&
    Object.hasOwn(value, "claim") &&
    sseValue81(value["claim"]) &&
    Object.hasOwn(value, "command") &&
    sseValue81(value["command"]) &&
    Object.hasOwn(value, "cwd") &&
    sseValue81(value["cwd"])
  )
}

function sseValue647(value: unknown): boolean {
  return value === "verifier"
}

function sseValue648(value: unknown): boolean {
  return isSseArray(value) && value.length >= 1 && sseValue81(value[0]) && value.slice(1).every(sseValue81)
}

function sseValue649(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "directory") &&
    sseValue81(value["directory"]) &&
    (!Object.hasOwn(value, "script") || sseValue81(value["script"]))
  )
}

function sseValue650(value: unknown): boolean {
  return isSseArray(value) && value.length >= 1 && sseValue649(value[0]) && value.slice(1).every(sseValue649)
}

function sseValue651(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "kind") &&
    sseValue647(value["kind"]) &&
    Object.hasOwn(value, "claim") &&
    sseValue81(value["claim"]) &&
    Object.hasOwn(value, "files") &&
    sseValue648(value["files"]) &&
    Object.hasOwn(value, "packages") &&
    sseValue650(value["packages"])
  )
}

function sseValue652(value: unknown): boolean {
  return sseValue646(value) || sseValue651(value)
}

function sseValue653(value: unknown): boolean {
  return isSseArray(value) && value.length >= 1 && sseValue652(value[0]) && value.slice(1).every(sseValue652)
}

function sseValue654(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "operationID") &&
    sseValue262(value["operationID"]) &&
    Object.hasOwn(value, "inputID") &&
    sseValue129(value["inputID"]) &&
    (!Object.hasOwn(value, "replacesOperationID") || sseValue262(value["replacesOperationID"])) &&
    (!Object.hasOwn(value, "taskID") || sseValue2(value["taskID"])) &&
    (!Object.hasOwn(value, "expectedRevision") || sseValue330(value["expectedRevision"])) &&
    Object.hasOwn(value, "target") &&
    sseValue642(value["target"]) &&
    (!Object.hasOwn(value, "description") || sseValue2(value["description"])) &&
    Object.hasOwn(value, "prompt") &&
    sseValue2(value["prompt"]) &&
    (!Object.hasOwn(value, "files") || sseValue644(value["files"])) &&
    (!Object.hasOwn(value, "reference") || sseValue645(value["reference"])) &&
    Object.hasOwn(value, "delivery") &&
    sseValue310(value["delivery"]) &&
    Object.hasOwn(value, "resume") &&
    sseValue37(value["resume"]) &&
    (!Object.hasOwn(value, "background") || sseValue37(value["background"])) &&
    (!Object.hasOwn(value, "acceptance") || sseValue653(value["acceptance"]))
  )
}

function sseValue655(value: unknown): boolean {
  return value === "model_tool"
}

function sseValue656(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "type") &&
    sseValue655(value["type"]) &&
    Object.hasOwn(value, "sessionID") &&
    sseValue11(value["sessionID"]) &&
    Object.hasOwn(value, "agent") &&
    sseValue2(value["agent"]) &&
    Object.hasOwn(value, "messageID") &&
    sseValue129(value["messageID"]) &&
    Object.hasOwn(value, "id") &&
    sseValue2(value["id"])
  )
}

function sseValue657(value: unknown): boolean {
  return value === "user_coordination"
}

function sseValue658(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "type") &&
    sseValue657(value["type"]) &&
    Object.hasOwn(value, "sessionID") &&
    sseValue11(value["sessionID"]) &&
    Object.hasOwn(value, "agent") &&
    sseValue2(value["agent"])
  )
}

function sseValue659(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "type") &&
    sseValue328(value["type"]) &&
    Object.hasOwn(value, "sessionID") &&
    sseValue11(value["sessionID"]) &&
    Object.hasOwn(value, "agent") &&
    sseValue2(value["agent"]) &&
    Object.hasOwn(value, "goalID") &&
    sseValue2(value["goalID"]) &&
    Object.hasOwn(value, "roundID") &&
    sseValue2(value["roundID"]) &&
    Object.hasOwn(value, "revision") &&
    sseValue330(value["revision"])
  )
}

function sseValue660(value: unknown): boolean {
  return value === "schedule_occurrence"
}

function sseValue661(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "type") &&
    sseValue660(value["type"]) &&
    Object.hasOwn(value, "sessionID") &&
    sseValue11(value["sessionID"]) &&
    Object.hasOwn(value, "agent") &&
    sseValue2(value["agent"]) &&
    Object.hasOwn(value, "scheduleID") &&
    sseValue2(value["scheduleID"]) &&
    Object.hasOwn(value, "occurrenceID") &&
    sseValue2(value["occurrenceID"]) &&
    Object.hasOwn(value, "revision") &&
    sseValue330(value["revision"])
  )
}

function sseValue662(value: unknown): boolean {
  return sseValue656(value) || sseValue658(value) || sseValue659(value) || sseValue661(value)
}

function sseValue663(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "agent") &&
    sseValue2(value["agent"]) &&
    (!Object.hasOwn(value, "eventID") || sseValue0(value["eventID"])) &&
    Object.hasOwn(value, "seq") &&
    sseValue6(value["seq"]) &&
    (!Object.hasOwn(value, "compositionDigest") || sseValue24(value["compositionDigest"]))
  )
}

function sseValue664(value: unknown): boolean {
  return isSseArray(value) && value.length >= 0 && value.slice(0).every(sseValue331)
}

function sseValue665(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "sessionID") &&
    sseValue11(value["sessionID"]) &&
    Object.hasOwn(value, "request") &&
    sseValue654(value["request"]) &&
    Object.hasOwn(value, "source") &&
    sseValue662(value["source"]) &&
    Object.hasOwn(value, "selection") &&
    sseValue663(value["selection"]) &&
    Object.hasOwn(value, "sourceLocation") &&
    sseValue10(value["sourceLocation"]) &&
    Object.hasOwn(value, "sourceMode") &&
    sseValue17(value["sourceMode"]) &&
    Object.hasOwn(value, "targetSessionID") &&
    sseValue11(value["targetSessionID"]) &&
    (!Object.hasOwn(value, "taskRevision") || sseValue184(value["taskRevision"])) &&
    (!Object.hasOwn(value, "predecessorID") || sseValue262(value["predecessorID"])) &&
    (!Object.hasOwn(value, "goalRounds") || sseValue664(value["goalRounds"]))
  )
}

function sseValue666(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue617(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue10(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue665(value["data"])
  )
}

function sseValue667(value: unknown): boolean {
  return value === "task.operation.changed"
}

function sseValue668(value: unknown): boolean {
  return value === "waiting"
}

function sseValue669(value: unknown): boolean {
  return value === "reserved"
}

function sseValue670(value: unknown): boolean {
  return value === "permission_pending"
}

function sseValue671(value: unknown): boolean {
  return value === "prepared"
}

function sseValue672(value: unknown): boolean {
  return value === "created"
}

function sseValue673(value: unknown): boolean {
  return value === "settled"
}

function sseValue674(value: unknown): boolean {
  return value === "blocked"
}

function sseValue675(value: unknown): boolean {
  return value === "recovery_required"
}

function sseValue676(value: unknown): boolean {
  return (
    sseValue668(value) ||
    sseValue669(value) ||
    sseValue670(value) ||
    sseValue671(value) ||
    sseValue672(value) ||
    sseValue220(value) ||
    sseValue222(value) ||
    sseValue673(value) ||
    sseValue674(value) ||
    sseValue204(value) ||
    sseValue511(value) ||
    sseValue675(value) ||
    sseValue188(value)
  )
}

function sseValue677(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "payload") &&
    sseValue307(value["payload"]) &&
    Object.hasOwn(value, "delivery") &&
    sseValue310(value["delivery"]) &&
    Object.hasOwn(value, "digest") &&
    sseValue350(value["digest"]) &&
    (!Object.hasOwn(value, "reference") || sseValue160(value["reference"]))
  )
}

function sseValue678(value: unknown): boolean {
  return value === "passed"
}

function sseValue679(value: unknown): boolean {
  return value === "missing_evidence"
}

function sseValue680(value: unknown): boolean {
  return sseValue678(value) || sseValue204(value) || sseValue679(value)
}

function sseValue681(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "sessionID") &&
    sseValue11(value["sessionID"]) &&
    Object.hasOwn(value, "messageID") &&
    sseValue129(value["messageID"]) &&
    Object.hasOwn(value, "id") &&
    sseValue2(value["id"])
  )
}

function sseValue682(value: unknown): boolean {
  return sseValue52(value) || sseValue647(value)
}

function sseValue683(value: unknown): boolean {
  return value === "unavailable"
}

function sseValue684(value: unknown): boolean {
  return value === "unchecked"
}

function sseValue685(value: unknown): boolean {
  return sseValue678(value) || sseValue204(value) || sseValue683(value) || sseValue684(value)
}

function sseValue686(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "claim") &&
    sseValue2(value["claim"]) &&
    Object.hasOwn(value, "status") &&
    sseValue680(value["status"]) &&
    (!Object.hasOwn(value, "source") || sseValue681(value["source"])) &&
    (!Object.hasOwn(value, "kind") || sseValue682(value["kind"])) &&
    (!Object.hasOwn(value, "command") || sseValue2(value["command"])) &&
    (!Object.hasOwn(value, "exit") || sseValue184(value["exit"])) &&
    (!Object.hasOwn(value, "outputDigest") || sseValue2(value["outputDigest"])) &&
    (!Object.hasOwn(value, "verifierStatus") || sseValue685(value["verifierStatus"])) &&
    (!Object.hasOwn(value, "reason") || sseValue2(value["reason"]))
  )
}

function sseValue687(value: unknown): boolean {
  return isSseArray(value) && value.length >= 0 && value.slice(0).every(sseValue686)
}

function sseValue688(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "status") &&
    sseValue680(value["status"]) &&
    Object.hasOwn(value, "claims") &&
    sseValue687(value["claims"]) &&
    (!Object.hasOwn(value, "compositionDigest") || sseValue24(value["compositionDigest"]))
  )
}

function sseValue689(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "sessionID") &&
    sseValue11(value["sessionID"]) &&
    Object.hasOwn(value, "inputID") &&
    sseValue129(value["inputID"]) &&
    (!Object.hasOwn(value, "messageIDs") || sseValue149(value["messageIDs"])) &&
    (!Object.hasOwn(value, "sharedInputs") || sseValue149(value["sharedInputs"])) &&
    (!Object.hasOwn(value, "resultEventID") || sseValue0(value["resultEventID"])) &&
    (!Object.hasOwn(value, "text") || sseValue2(value["text"])) &&
    (!Object.hasOwn(value, "digest") || sseValue350(value["digest"])) &&
    (!Object.hasOwn(value, "verification") || sseValue688(value["verification"]))
  )
}

function sseValue690(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "consumerSessionID") &&
    sseValue11(value["consumerSessionID"]) &&
    Object.hasOwn(value, "assistantMessageID") &&
    sseValue129(value["assistantMessageID"]) &&
    Object.hasOwn(value, "eventID") &&
    sseValue0(value["eventID"]) &&
    Object.hasOwn(value, "resultDigest") &&
    sseValue350(value["resultDigest"])
  )
}

function sseValue691(value: unknown): boolean {
  return isSseArray(value) && value.length >= 0 && value.slice(0).every(sseValue690)
}

function sseValue692(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "code") &&
    sseValue2(value["code"]) &&
    Object.hasOwn(value, "message") &&
    sseValue2(value["message"])
  )
}

function sseValue693(value: unknown): boolean {
  return sseValue692(value) || sseValue88(value)
}

function sseValue694(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    (!Object.hasOwn(value, "phase") || sseValue676(value["phase"])) &&
    (!Object.hasOwn(value, "taskID") || sseValue2(value["taskID"])) &&
    (!Object.hasOwn(value, "taskRevision") || sseValue330(value["taskRevision"])) &&
    (!Object.hasOwn(value, "targetSessionID") || sseValue11(value["targetSessionID"])) &&
    (!Object.hasOwn(value, "prepared") || sseValue677(value["prepared"])) &&
    (!Object.hasOwn(value, "result") || sseValue689(value["result"])) &&
    (!Object.hasOwn(value, "consumers") || sseValue691(value["consumers"])) &&
    (!Object.hasOwn(value, "error") || sseValue693(value["error"])) &&
    (!Object.hasOwn(value, "cancelIntent") || sseValue37(value["cancelIntent"]))
  )
}

function sseValue695(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "sessionID") &&
    sseValue11(value["sessionID"]) &&
    Object.hasOwn(value, "operationID") &&
    sseValue262(value["operationID"]) &&
    Object.hasOwn(value, "change") &&
    sseValue694(value["change"])
  )
}

function sseValue696(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue667(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue10(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue695(value["data"])
  )
}

function sseValue697(value: unknown): boolean {
  return Number(sseValue666(value)) + Number(sseValue696(value)) === 1
}

function sseValue698(value: unknown): boolean {
  return value === "log.synced"
}

function sseValue699(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "type") &&
    sseValue698(value["type"]) &&
    Object.hasOwn(value, "aggregateID") &&
    sseValue2(value["aggregateID"]) &&
    (!Object.hasOwn(value, "seq") || sseValue6(value["seq"]))
  )
}

function sseValue700(value: unknown): boolean {
  return sseValue616(value) || sseValue697(value) || sseValue699(value)
}

function sseValue701(value: unknown): boolean {
  return value === "location.shutdown"
}

function sseValue702(value: unknown): boolean {
  return isSseRecord(value) && Object.hasOwn(value, "directory") && sseValue2(value["directory"])
}

function sseValue703(value: unknown): boolean {
  return value !== null && value !== undefined
}

function sseValue704(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue701(value["type"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue703(value["data"])
  )
}

function sseValue705(value: unknown): boolean {
  return value === "models-dev.refreshed"
}

function sseValue706(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue705(value["type"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue703(value["data"])
  )
}

function sseValue707(value: unknown): boolean {
  return value === "credential.updated"
}

function sseValue708(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue707(value["type"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue703(value["data"])
  )
}

function sseValue709(value: unknown): boolean {
  return value === "credential.switched"
}

function sseValue710(value: unknown): boolean {
  return sseValue2(value) || sseValue88(value)
}

function sseValue711(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "integrationID") &&
    sseValue2(value["integrationID"]) &&
    Object.hasOwn(value, "credentialID") &&
    sseValue710(value["credentialID"])
  )
}

function sseValue712(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue709(value["type"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue711(value["data"])
  )
}

function sseValue713(value: unknown): boolean {
  return value === "integration.updated"
}

function sseValue714(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue713(value["type"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue703(value["data"])
  )
}

function sseValue715(value: unknown): boolean {
  return value === "provider.updated"
}

function sseValue716(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue715(value["type"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue703(value["data"])
  )
}

function sseValue717(value: unknown): boolean {
  return value === "provider.discovery.updated"
}

function sseValue718(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "providerID") &&
    sseValue2(value["providerID"]) &&
    (!Object.hasOwn(value, "connection") || sseValue74(value["connection"]))
  )
}

function sseValue719(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue717(value["type"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue718(value["data"])
  )
}

function sseValue720(value: unknown): boolean {
  return value === "model.updated"
}

function sseValue721(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue720(value["type"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue703(value["data"])
  )
}

function sseValue722(value: unknown): boolean {
  return value === "agent.updated"
}

function sseValue723(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue722(value["type"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue703(value["data"])
  )
}

function sseValue724(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue5(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue163(value["data"])
  )
}

function sseValue725(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue165(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue166(value["data"])
  )
}

function sseValue726(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue168(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue172(value["data"])
  )
}

function sseValue727(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue174(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue175(value["data"])
  )
}

function sseValue728(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue177(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue178(value["data"])
  )
}

function sseValue729(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue180(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue181(value["data"])
  )
}

function sseValue730(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue183(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue194(value["data"])
  )
}

function sseValue731(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue196(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue217(value["data"])
  )
}

function sseValue732(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue219(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue228(value["data"])
  )
}

function sseValue733(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue230(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue233(value["data"])
  )
}

function sseValue734(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue235(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue265(value["data"])
  )
}

function sseValue735(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue267(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue268(value["data"])
  )
}

function sseValue736(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue270(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue271(value["data"])
  )
}

function sseValue737(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue273(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue274(value["data"])
  )
}

function sseValue738(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue276(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue277(value["data"])
  )
}

function sseValue739(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue279(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue280(value["data"])
  )
}

function sseValue740(value: unknown): boolean {
  return value === "session.usage.updated"
}

function sseValue741(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "sessionID") &&
    sseValue11(value["sessionID"]) &&
    Object.hasOwn(value, "cost") &&
    sseValue1(value["cost"]) &&
    Object.hasOwn(value, "tokens") &&
    sseValue261(value["tokens"]) &&
    (!Object.hasOwn(value, "unknownPriceAttempts") || sseValue6(value["unknownPriceAttempts"])) &&
    (!Object.hasOwn(value, "missingUsageAttempts") || sseValue6(value["missingUsageAttempts"]))
  )
}

function sseValue742(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue740(value["type"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue741(value["data"])
  )
}

function sseValue743(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue282(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue284(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue285(value["data"])
  )
}

function sseValue744(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue287(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue284(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue294(value["data"])
  )
}

function sseValue745(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue296(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue298(value["data"])
  )
}

function sseValue746(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue300(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue355(value["data"])
  )
}

function sseValue747(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue357(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue358(value["data"])
  )
}

function sseValue748(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue360(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue361(value["data"])
  )
}

function sseValue749(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue363(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue285(value["data"])
  )
}

function sseValue750(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue365(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue366(value["data"])
  )
}

function sseValue751(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue368(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue369(value["data"])
  )
}

function sseValue752(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue371(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue375(value["data"])
  )
}

function sseValue753(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue377(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue284(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue381(value["data"])
  )
}

function sseValue754(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue383(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue384(value["data"])
  )
}

function sseValue755(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue386(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue387(value["data"])
  )
}

function sseValue756(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue389(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue397(value["data"])
  )
}

function sseValue757(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue399(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue401(value["data"])
  )
}

function sseValue758(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue403(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue498(value["data"])
  )
}

function sseValue759(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue500(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue508(value["data"])
  )
}

function sseValue760(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue510(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue525(value["data"])
  )
}

function sseValue761(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue527(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue528(value["data"])
  )
}

function sseValue762(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue530(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue531(value["data"])
  )
}

function sseValue763(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue533(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue534(value["data"])
  )
}

function sseValue764(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue536(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue537(value["data"])
  )
}

function sseValue765(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue539(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue541(value["data"])
  )
}

function sseValue766(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue543(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue544(value["data"])
  )
}

function sseValue767(value: unknown): boolean {
  return value === "session.text.delta"
}

function sseValue768(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "sessionID") &&
    sseValue11(value["sessionID"]) &&
    Object.hasOwn(value, "assistantMessageID") &&
    sseValue129(value["assistantMessageID"]) &&
    Object.hasOwn(value, "ordinal") &&
    sseValue6(value["ordinal"]) &&
    Object.hasOwn(value, "delta") &&
    sseValue2(value["delta"])
  )
}

function sseValue769(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue767(value["type"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue768(value["data"])
  )
}

function sseValue770(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue546(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue547(value["data"])
  )
}

function sseValue771(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue549(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue550(value["data"])
  )
}

function sseValue772(value: unknown): boolean {
  return value === "session.reasoning.delta"
}

function sseValue773(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue772(value["type"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue768(value["data"])
  )
}

function sseValue774(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue552(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue547(value["data"])
  )
}

function sseValue775(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue554(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue555(value["data"])
  )
}

function sseValue776(value: unknown): boolean {
  return value === "session.tool.input.delta"
}

function sseValue777(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "sessionID") &&
    sseValue11(value["sessionID"]) &&
    Object.hasOwn(value, "assistantMessageID") &&
    sseValue129(value["assistantMessageID"]) &&
    Object.hasOwn(value, "id") &&
    sseValue2(value["id"]) &&
    Object.hasOwn(value, "delta") &&
    sseValue2(value["delta"])
  )
}

function sseValue778(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue776(value["type"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue777(value["data"])
  )
}

function sseValue779(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue557(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue558(value["data"])
  )
}

function sseValue780(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue560(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue561(value["data"])
  )
}

function sseValue781(value: unknown): boolean {
  return value === "session.tool.progress"
}

function sseValue782(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "sessionID") &&
    sseValue11(value["sessionID"]) &&
    Object.hasOwn(value, "assistantMessageID") &&
    sseValue129(value["assistantMessageID"]) &&
    Object.hasOwn(value, "id") &&
    sseValue2(value["id"]) &&
    Object.hasOwn(value, "metadata") &&
    sseValue137(value["metadata"])
  )
}

function sseValue783(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue781(value["type"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue782(value["data"])
  )
}

function sseValue784(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue563(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue284(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue564(value["data"])
  )
}

function sseValue785(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue566(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue284(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue567(value["data"])
  )
}

function sseValue786(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue569(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue570(value["data"])
  )
}

function sseValue787(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue572(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue576(value["data"])
  )
}

function sseValue788(value: unknown): boolean {
  return value === "session.compaction.delta"
}

function sseValue789(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "sessionID") &&
    sseValue11(value["sessionID"]) &&
    Object.hasOwn(value, "text") &&
    sseValue2(value["text"])
  )
}

function sseValue790(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue788(value["type"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue789(value["data"])
  )
}

function sseValue791(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue578(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue580(value["data"])
  )
}

function sseValue792(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue582(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue583(value["data"])
  )
}

function sseValue793(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue585(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue592(value["data"])
  )
}

function sseValue794(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue594(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue285(value["data"])
  )
}

function sseValue795(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue596(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue597(value["data"])
  )
}

function sseValue796(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue599(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue600(value["data"])
  )
}

function sseValue797(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue602(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue603(value["data"])
  )
}

function sseValue798(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue605(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue606(value["data"])
  )
}

function sseValue799(value: unknown): boolean {
  return value === "session.goal.updated"
}

function sseValue800(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "seq") &&
    sseValue6(value["seq"])
  )
}

function sseValue801(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    (!Object.hasOwn(value, "agent") || sseValue2(value["agent"])) &&
    (!Object.hasOwn(value, "event") || sseValue800(value["event"])) &&
    (!Object.hasOwn(value, "compositionDigest") || sseValue24(value["compositionDigest"]))
  )
}

function sseValue802(value: unknown): boolean {
  return value === "command_result"
}

function sseValue803(value: unknown): boolean {
  return isSseArray(value) && value.length >= 0 && value.slice(0).every(sseValue81)
}

function sseValue804(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "sessionID") &&
    sseValue11(value["sessionID"]) &&
    Object.hasOwn(value, "assistantMessageID") &&
    sseValue129(value["assistantMessageID"]) &&
    Object.hasOwn(value, "toolCallID") &&
    sseValue2(value["toolCallID"])
  )
}

function sseValue805(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue81(value["id"]) &&
    (!Object.hasOwn(value, "operation") || sseValue263(value["operation"])) &&
    Object.hasOwn(value, "kind") &&
    sseValue802(value["kind"]) &&
    Object.hasOwn(value, "command") &&
    sseValue81(value["command"]) &&
    Object.hasOwn(value, "cwd") &&
    sseValue81(value["cwd"]) &&
    Object.hasOwn(value, "exit") &&
    sseValue184(value["exit"]) &&
    Object.hasOwn(value, "outputIncludes") &&
    sseValue803(value["outputIncludes"]) &&
    (!Object.hasOwn(value, "producer") || sseValue804(value["producer"])) &&
    (!Object.hasOwn(value, "sourceSnapshot") || sseValue2(value["sourceSnapshot"]))
  )
}

function sseValue806(value: unknown): boolean {
  return value === "artifact"
}

function sseValue807(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue81(value["id"]) &&
    (!Object.hasOwn(value, "operation") || sseValue263(value["operation"])) &&
    Object.hasOwn(value, "kind") &&
    sseValue806(value["kind"]) &&
    Object.hasOwn(value, "sessionID") &&
    sseValue11(value["sessionID"]) &&
    Object.hasOwn(value, "artifactID") &&
    sseValue81(value["artifactID"]) &&
    Object.hasOwn(value, "revision") &&
    sseValue24(value["revision"]) &&
    Object.hasOwn(value, "relativePath") &&
    sseValue81(value["relativePath"])
  )
}

function sseValue808(value: unknown): boolean {
  return value === "human_acceptance"
}

function sseValue809(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue81(value["id"]) &&
    (!Object.hasOwn(value, "operation") || sseValue263(value["operation"])) &&
    Object.hasOwn(value, "kind") &&
    sseValue808(value["kind"]) &&
    Object.hasOwn(value, "description") &&
    sseValue81(value["description"])
  )
}

function sseValue810(value: unknown): boolean {
  return sseValue805(value) || sseValue807(value) || sseValue809(value)
}

function sseValue811(value: unknown): boolean {
  return isSseArray(value) && value.length >= 1 && sseValue810(value[0]) && value.slice(1).every(sseValue810)
}

function sseValue812(value: unknown): boolean {
  return isSseArray(value) && value.length >= 0 && value.slice(0).every(sseValue263)
}

function sseValue813(value: unknown): boolean {
  return value === "paused"
}

function sseValue814(value: unknown): boolean {
  return sseValue187(value) || sseValue813(value) || sseValue224(value) || sseValue511(value)
}

function sseValue815(value: unknown): boolean {
  return value === "budget"
}

function sseValue816(value: unknown): boolean {
  return sseValue301(value) || sseValue815(value) || sseValue674(value) || sseValue675(value)
}

function sseValue817(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    (!Object.hasOwn(value, "rounds") || sseValue330(value["rounds"])) &&
    (!Object.hasOwn(value, "steps") || sseValue330(value["steps"])) &&
    (!Object.hasOwn(value, "attempts") || sseValue330(value["attempts"])) &&
    (!Object.hasOwn(value, "tokens") || sseValue330(value["tokens"])) &&
    (!Object.hasOwn(value, "activeMilliseconds") || sseValue330(value["activeMilliseconds"]))
  )
}

function sseValue818(value: unknown): boolean {
  return value === "unverified"
}

function sseValue819(value: unknown): boolean {
  return sseValue224(value) || sseValue204(value) || sseValue225(value) || sseValue818(value)
}

function sseValue820(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "goalID") &&
    sseValue329(value["goalID"]) &&
    Object.hasOwn(value, "sessionID") &&
    sseValue11(value["sessionID"]) &&
    Object.hasOwn(value, "revision") &&
    sseValue330(value["revision"]) &&
    Object.hasOwn(value, "roundID") &&
    sseValue2(value["roundID"]) &&
    Object.hasOwn(value, "inputID") &&
    sseValue129(value["inputID"]) &&
    Object.hasOwn(value, "selection") &&
    sseValue801(value["selection"]) &&
    Object.hasOwn(value, "trigger") &&
    sseValue2(value["trigger"]) &&
    Object.hasOwn(value, "createdAt") &&
    sseValue6(value["createdAt"]) &&
    (!Object.hasOwn(value, "settledAt") || sseValue6(value["settledAt"])) &&
    (!Object.hasOwn(value, "outcome") || sseValue819(value["outcome"]))
  )
}

function sseValue821(value: unknown): boolean {
  return isSseArray(value) && value.length >= 0 && value.slice(0).every(sseValue820)
}

function sseValue822(value: unknown): boolean {
  return value === "coordinator"
}

function sseValue823(value: unknown): boolean {
  return value === "worker"
}

function sseValue824(value: unknown): boolean {
  return value === "auxiliary"
}

function sseValue825(value: unknown): boolean {
  return sseValue822(value) || sseValue823(value) || sseValue315(value) || sseValue824(value)
}

function sseValue826(value: unknown): boolean {
  return isSseArray(value) && value.length >= 1 && sseValue331(value[0]) && value.slice(1).every(sseValue331)
}

function sseValue827(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue2(value["id"]) &&
    Object.hasOwn(value, "sessionID") &&
    sseValue11(value["sessionID"]) &&
    (!Object.hasOwn(value, "assistantMessageID") || sseValue129(value["assistantMessageID"])) &&
    Object.hasOwn(value, "kind") &&
    sseValue825(value["kind"]) &&
    Object.hasOwn(value, "rounds") &&
    sseValue826(value["rounds"]) &&
    (!Object.hasOwn(value, "operation") || sseValue263(value["operation"])) &&
    (!Object.hasOwn(value, "operations") || sseValue812(value["operations"])) &&
    Object.hasOwn(value, "dispatchedAt") &&
    sseValue6(value["dispatchedAt"]) &&
    (!Object.hasOwn(value, "settledAt") || sseValue6(value["settledAt"])) &&
    (!Object.hasOwn(value, "usage") || sseValue261(value["usage"]))
  )
}

function sseValue828(value: unknown): boolean {
  return isSseArray(value) && value.length >= 0 && value.slice(0).every(sseValue827)
}

function sseValue829(value: unknown): boolean {
  return isSseArray(value) && value.length >= 0 && value.slice(0).every(sseValue330)
}

function sseValue830(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "eventID") &&
    sseValue0(value["eventID"]) &&
    Object.hasOwn(value, "sessionID") &&
    sseValue11(value["sessionID"]) &&
    Object.hasOwn(value, "assistantMessageID") &&
    sseValue129(value["assistantMessageID"]) &&
    Object.hasOwn(value, "toolCallID") &&
    sseValue2(value["toolCallID"]) &&
    (!Object.hasOwn(value, "sourceSnapshot") || sseValue2(value["sourceSnapshot"]))
  )
}

function sseValue831(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue390(value["id"]) &&
    Object.hasOwn(value, "command") &&
    sseValue2(value["command"]) &&
    Object.hasOwn(value, "cwd") &&
    sseValue2(value["cwd"]) &&
    (!Object.hasOwn(value, "exit") || sseValue1(value["exit"])) &&
    (!Object.hasOwn(value, "signal") || sseValue2(value["signal"])) &&
    Object.hasOwn(value, "timeout") &&
    sseValue37(value["timeout"]) &&
    Object.hasOwn(value, "truncated") &&
    sseValue37(value["truncated"]) &&
    Object.hasOwn(value, "outputDigest") &&
    sseValue350(value["outputDigest"]) &&
    Object.hasOwn(value, "started") &&
    sseValue6(value["started"]) &&
    Object.hasOwn(value, "completed") &&
    sseValue6(value["completed"])
  )
}

function sseValue832(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue2(value["id"]) &&
    Object.hasOwn(value, "conditionID") &&
    sseValue2(value["conditionID"]) &&
    Object.hasOwn(value, "revision") &&
    sseValue330(value["revision"]) &&
    Object.hasOwn(value, "acceptedRevisions") &&
    sseValue829(value["acceptedRevisions"]) &&
    (!Object.hasOwn(value, "operation") || sseValue263(value["operation"])) &&
    (!Object.hasOwn(value, "operations") || sseValue812(value["operations"])) &&
    Object.hasOwn(value, "recordedAt") &&
    sseValue6(value["recordedAt"]) &&
    Object.hasOwn(value, "kind") &&
    sseValue802(value["kind"]) &&
    Object.hasOwn(value, "producer") &&
    sseValue830(value["producer"]) &&
    Object.hasOwn(value, "result") &&
    sseValue831(value["result"]) &&
    Object.hasOwn(value, "outputIncludes") &&
    sseValue206(value["outputIncludes"])
  )
}

function sseValue833(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "sessionID") &&
    sseValue11(value["sessionID"]) &&
    Object.hasOwn(value, "artifactID") &&
    sseValue2(value["artifactID"]) &&
    Object.hasOwn(value, "revision") &&
    sseValue24(value["revision"]) &&
    Object.hasOwn(value, "relativePath") &&
    sseValue2(value["relativePath"])
  )
}

function sseValue834(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue2(value["id"]) &&
    Object.hasOwn(value, "conditionID") &&
    sseValue2(value["conditionID"]) &&
    Object.hasOwn(value, "revision") &&
    sseValue330(value["revision"]) &&
    Object.hasOwn(value, "acceptedRevisions") &&
    sseValue829(value["acceptedRevisions"]) &&
    (!Object.hasOwn(value, "operation") || sseValue263(value["operation"])) &&
    (!Object.hasOwn(value, "operations") || sseValue812(value["operations"])) &&
    Object.hasOwn(value, "recordedAt") &&
    sseValue6(value["recordedAt"]) &&
    Object.hasOwn(value, "kind") &&
    sseValue806(value["kind"]) &&
    Object.hasOwn(value, "producer") &&
    sseValue833(value["producer"])
  )
}

function sseValue835(value: unknown): boolean {
  return value === "authenticated_user"
}

function sseValue836(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue2(value["id"]) &&
    Object.hasOwn(value, "conditionID") &&
    sseValue2(value["conditionID"]) &&
    Object.hasOwn(value, "revision") &&
    sseValue330(value["revision"]) &&
    Object.hasOwn(value, "acceptedRevisions") &&
    sseValue829(value["acceptedRevisions"]) &&
    (!Object.hasOwn(value, "operation") || sseValue263(value["operation"])) &&
    (!Object.hasOwn(value, "operations") || sseValue812(value["operations"])) &&
    Object.hasOwn(value, "recordedAt") &&
    sseValue6(value["recordedAt"]) &&
    Object.hasOwn(value, "kind") &&
    sseValue808(value["kind"]) &&
    Object.hasOwn(value, "evidenceSetDigest") &&
    sseValue350(value["evidenceSetDigest"]) &&
    Object.hasOwn(value, "evidenceIDs") &&
    sseValue206(value["evidenceIDs"]) &&
    Object.hasOwn(value, "source") &&
    sseValue835(value["source"])
  )
}

function sseValue837(value: unknown): boolean {
  return sseValue832(value) || sseValue834(value) || sseValue836(value)
}

function sseValue838(value: unknown): boolean {
  return isSseArray(value) && value.length >= 0 && value.slice(0).every(sseValue837)
}

function sseValue839(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "steps") &&
    sseValue6(value["steps"]) &&
    Object.hasOwn(value, "attempts") &&
    sseValue6(value["attempts"]) &&
    Object.hasOwn(value, "recordedTokens") &&
    sseValue6(value["recordedTokens"]) &&
    Object.hasOwn(value, "sharedTokens") &&
    sseValue6(value["sharedTokens"]) &&
    Object.hasOwn(value, "unknownAttempts") &&
    sseValue6(value["unknownAttempts"]) &&
    Object.hasOwn(value, "pendingAttempts") &&
    sseValue6(value["pendingAttempts"])
  )
}

function sseValue840(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "rounds") &&
    sseValue6(value["rounds"]) &&
    Object.hasOwn(value, "activeMilliseconds") &&
    sseValue6(value["activeMilliseconds"]) &&
    Object.hasOwn(value, "coordinator") &&
    sseValue839(value["coordinator"]) &&
    Object.hasOwn(value, "worker") &&
    sseValue839(value["worker"]) &&
    Object.hasOwn(value, "compaction") &&
    sseValue839(value["compaction"]) &&
    Object.hasOwn(value, "auxiliary") &&
    sseValue839(value["auxiliary"])
  )
}

function sseValue841(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue329(value["id"]) &&
    Object.hasOwn(value, "sessionID") &&
    sseValue11(value["sessionID"]) &&
    Object.hasOwn(value, "metaAgentID") &&
    sseValue117(value["metaAgentID"]) &&
    Object.hasOwn(value, "agent") &&
    sseValue2(value["agent"]) &&
    Object.hasOwn(value, "selection") &&
    sseValue801(value["selection"]) &&
    Object.hasOwn(value, "objective") &&
    sseValue81(value["objective"]) &&
    Object.hasOwn(value, "conditions") &&
    sseValue811(value["conditions"]) &&
    Object.hasOwn(value, "taskRefs") &&
    sseValue812(value["taskRefs"]) &&
    Object.hasOwn(value, "revision") &&
    sseValue330(value["revision"]) &&
    Object.hasOwn(value, "status") &&
    sseValue814(value["status"]) &&
    Object.hasOwn(value, "revisionCreatedAt") &&
    sseValue6(value["revisionCreatedAt"]) &&
    (!Object.hasOwn(value, "pauseReason") || sseValue816(value["pauseReason"])) &&
    (!Object.hasOwn(value, "pauseCode") || sseValue2(value["pauseCode"])) &&
    Object.hasOwn(value, "pauseVersion") &&
    sseValue6(value["pauseVersion"]) &&
    Object.hasOwn(value, "budget") &&
    sseValue817(value["budget"]) &&
    Object.hasOwn(value, "rounds") &&
    sseValue821(value["rounds"]) &&
    Object.hasOwn(value, "attempts") &&
    sseValue828(value["attempts"]) &&
    Object.hasOwn(value, "evidence") &&
    sseValue838(value["evidence"]) &&
    (!Object.hasOwn(value, "currentEvidenceIDs") || sseValue206(value["currentEvidenceIDs"])) &&
    Object.hasOwn(value, "evidenceSetDigest") &&
    sseValue350(value["evidenceSetDigest"]) &&
    Object.hasOwn(value, "satisfiedConditionIDs") &&
    sseValue206(value["satisfiedConditionIDs"]) &&
    (!Object.hasOwn(value, "lastRoundInputID") || sseValue129(value["lastRoundInputID"])) &&
    (!Object.hasOwn(value, "activeSince") || sseValue6(value["activeSince"])) &&
    Object.hasOwn(value, "activeMilliseconds") &&
    sseValue6(value["activeMilliseconds"]) &&
    Object.hasOwn(value, "accounting") &&
    sseValue840(value["accounting"]) &&
    Object.hasOwn(value, "createdAt") &&
    sseValue6(value["createdAt"]) &&
    Object.hasOwn(value, "updatedAt") &&
    sseValue6(value["updatedAt"])
  )
}

function sseValue842(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "sessionID") &&
    sseValue11(value["sessionID"]) &&
    Object.hasOwn(value, "goal") &&
    sseValue841(value["goal"])
  )
}

function sseValue843(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue799(value["type"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue842(value["data"])
  )
}

function sseValue844(value: unknown): boolean {
  return value === "schedule.updated"
}

function sseValue845(value: unknown): boolean {
  return typeof value === "string" && typeof value === "string" && value.startsWith("sch")
}

function sseValue846(value: unknown): boolean {
  return value === "reminder"
}

function sseValue847(value: unknown): boolean {
  return sseValue846(value)
}

function sseValue848(value: unknown): boolean {
  return value === "pending"
}

function sseValue849(value: unknown): boolean {
  return sseValue848(value) || sseValue222(value) || sseValue224(value) || sseValue511(value) || sseValue204(value)
}

function sseValue850(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue845(value["id"]) &&
    Object.hasOwn(value, "sessionID") &&
    sseValue2(value["sessionID"]) &&
    Object.hasOwn(value, "kind") &&
    sseValue847(value["kind"]) &&
    Object.hasOwn(value, "content") &&
    sseValue2(value["content"]) &&
    Object.hasOwn(value, "dueAt") &&
    sseValue87(value["dueAt"]) &&
    Object.hasOwn(value, "timezone") &&
    sseValue2(value["timezone"]) &&
    Object.hasOwn(value, "status") &&
    sseValue849(value["status"]) &&
    Object.hasOwn(value, "attempts") &&
    sseValue87(value["attempts"]) &&
    (!Object.hasOwn(value, "nextAttemptAt") || sseValue87(value["nextAttemptAt"])) &&
    (!Object.hasOwn(value, "leaseOwner") || sseValue2(value["leaseOwner"])) &&
    (!Object.hasOwn(value, "leaseExpiresAt") || sseValue87(value["leaseExpiresAt"])) &&
    Object.hasOwn(value, "deliveryKey") &&
    sseValue2(value["deliveryKey"]) &&
    Object.hasOwn(value, "createdAt") &&
    sseValue87(value["createdAt"]) &&
    Object.hasOwn(value, "updatedAt") &&
    sseValue87(value["updatedAt"])
  )
}

function sseValue851(value: unknown): boolean {
  return isSseArray(value) && value.length >= 0 && value.slice(0).every(sseValue850)
}

function sseValue852(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "sessionID") &&
    sseValue11(value["sessionID"]) &&
    Object.hasOwn(value, "schedules") &&
    sseValue851(value["schedules"])
  )
}

function sseValue853(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue844(value["type"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue852(value["data"])
  )
}

function sseValue854(value: unknown): boolean {
  return value === "schedule.delivered"
}

function sseValue855(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "deliveryKey") &&
    sseValue2(value["deliveryKey"]) &&
    Object.hasOwn(value, "scheduleID") &&
    sseValue845(value["scheduleID"]) &&
    Object.hasOwn(value, "sessionID") &&
    sseValue2(value["sessionID"]) &&
    Object.hasOwn(value, "kind") &&
    sseValue847(value["kind"]) &&
    Object.hasOwn(value, "content") &&
    sseValue2(value["content"]) &&
    Object.hasOwn(value, "deliveredAt") &&
    sseValue87(value["deliveredAt"]) &&
    Object.hasOwn(value, "caughtUp") &&
    sseValue37(value["caughtUp"]) &&
    (!Object.hasOwn(value, "isRead") || sseValue37(value["isRead"])) &&
    Object.hasOwn(value, "createdAt") &&
    sseValue87(value["createdAt"])
  )
}

function sseValue856(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "sessionID") &&
    sseValue11(value["sessionID"]) &&
    Object.hasOwn(value, "delivery") &&
    sseValue855(value["delivery"])
  )
}

function sseValue857(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue854(value["type"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue856(value["data"])
  )
}

function sseValue858(value: unknown): boolean {
  return value === "schedule.delivery.read"
}

function sseValue859(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "deliveryKey") &&
    sseValue2(value["deliveryKey"]) &&
    Object.hasOwn(value, "sessionID") &&
    sseValue11(value["sessionID"]) &&
    Object.hasOwn(value, "isRead") &&
    sseValue501(value["isRead"])
  )
}

function sseValue860(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue858(value["type"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue859(value["data"])
  )
}

function sseValue861(value: unknown): boolean {
  return value === "schedule.rule.updated"
}

function sseValue862(value: unknown): boolean {
  return value === "goal"
}

function sseValue863(value: unknown): boolean {
  return sseValue846(value) || sseValue41(value) || sseValue862(value) || sseValue124(value)
}

function sseValue864(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "cron") &&
    sseValue2(value["cron"]) &&
    (!Object.hasOwn(value, "timezone") || sseValue2(value["timezone"])) &&
    Object.hasOwn(value, "enabled") &&
    sseValue37(value["enabled"])
  )
}

function sseValue865(value: unknown): boolean {
  return value === "existing"
}

function sseValue866(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "policy") &&
    sseValue865(value["policy"]) &&
    Object.hasOwn(value, "sessionID") &&
    sseValue11(value["sessionID"])
  )
}

function sseValue867(value: unknown): boolean {
  return value === "new_once"
}

function sseValue868(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "policy") &&
    sseValue867(value["policy"]) &&
    Object.hasOwn(value, "template") &&
    sseValue639(value["template"])
  )
}

function sseValue869(value: unknown): boolean {
  return value === "new"
}

function sseValue870(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "policy") &&
    sseValue869(value["policy"]) &&
    Object.hasOwn(value, "template") &&
    sseValue639(value["template"])
  )
}

function sseValue871(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "goalRevision") &&
    sseValue330(value["goalRevision"]) &&
    Object.hasOwn(value, "pauseVersion") &&
    sseValue6(value["pauseVersion"])
  )
}

function sseValue872(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "policy") &&
    sseValue862(value["policy"]) &&
    Object.hasOwn(value, "goalID") &&
    sseValue2(value["goalID"]) &&
    (!Object.hasOwn(value, "resumeAuthorization") || sseValue871(value["resumeAuthorization"]))
  )
}

function sseValue873(value: unknown): boolean {
  return value === "legacy_child"
}

function sseValue874(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "policy") &&
    sseValue873(value["policy"]) &&
    (!Object.hasOwn(value, "agentID") || sseValue2(value["agentID"]))
  )
}

function sseValue875(value: unknown): boolean {
  return sseValue866(value) || sseValue868(value) || sseValue870(value) || sseValue872(value) || sseValue874(value)
}

function sseValue876(value: unknown): boolean {
  return value === "catch_up"
}

function sseValue877(value: unknown): boolean {
  return value === "skip"
}

function sseValue878(value: unknown): boolean {
  return sseValue876(value) || sseValue877(value)
}

function sseValue879(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "delivery") &&
    sseValue352(value["delivery"]) &&
    Object.hasOwn(value, "missed") &&
    sseValue878(value["missed"]) &&
    (!Object.hasOwn(value, "acceptance") || sseValue653(value["acceptance"]))
  )
}

function sseValue880(value: unknown): boolean {
  return sseValue848(value) || sseValue813(value) || sseValue224(value) || sseValue511(value) || sseValue204(value)
}

function sseValue881(value: unknown): boolean {
  return typeof value === "string" && typeof value === "string" && value.startsWith("sco_")
}

function sseValue882(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue845(value["id"]) &&
    Object.hasOwn(value, "sessionID") &&
    sseValue11(value["sessionID"]) &&
    Object.hasOwn(value, "kind") &&
    sseValue863(value["kind"]) &&
    Object.hasOwn(value, "content") &&
    sseValue2(value["content"]) &&
    Object.hasOwn(value, "dueAt") &&
    sseValue87(value["dueAt"]) &&
    (!Object.hasOwn(value, "recurrence") || sseValue864(value["recurrence"])) &&
    Object.hasOwn(value, "timezone") &&
    sseValue2(value["timezone"]) &&
    (!Object.hasOwn(value, "target") || sseValue875(value["target"])) &&
    Object.hasOwn(value, "executionPolicy") &&
    sseValue879(value["executionPolicy"]) &&
    (!Object.hasOwn(value, "sourceAgent") || sseValue2(value["sourceAgent"])) &&
    (!Object.hasOwn(value, "taskID") || sseValue2(value["taskID"])) &&
    Object.hasOwn(value, "revision") &&
    sseValue330(value["revision"]) &&
    Object.hasOwn(value, "status") &&
    sseValue880(value["status"]) &&
    (!Object.hasOwn(value, "nextDueAt") || sseValue87(value["nextDueAt"])) &&
    (!Object.hasOwn(value, "activeOccurrenceID") || sseValue881(value["activeOccurrenceID"])) &&
    (!Object.hasOwn(value, "boundTargetSessionID") || sseValue11(value["boundTargetSessionID"])) &&
    (!Object.hasOwn(value, "error") || sseValue692(value["error"])) &&
    Object.hasOwn(value, "createdAt") &&
    sseValue87(value["createdAt"]) &&
    Object.hasOwn(value, "updatedAt") &&
    sseValue87(value["updatedAt"])
  )
}

function sseValue883(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "sessionID") &&
    sseValue11(value["sessionID"]) &&
    Object.hasOwn(value, "rule") &&
    sseValue882(value["rule"])
  )
}

function sseValue884(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue861(value["type"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue883(value["data"])
  )
}

function sseValue885(value: unknown): boolean {
  return value === "schedule.occurrence.updated"
}

function sseValue886(value: unknown): boolean {
  return value === "claimed"
}

function sseValue887(value: unknown): boolean {
  return value === "skipped"
}

function sseValue888(value: unknown): boolean {
  return (
    sseValue886(value) ||
    sseValue220(value) ||
    sseValue222(value) ||
    sseValue224(value) ||
    sseValue204(value) ||
    sseValue511(value) ||
    sseValue674(value) ||
    sseValue887(value) ||
    sseValue675(value)
  )
}

function sseValue889(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "targetSessionID") &&
    sseValue11(value["targetSessionID"]) &&
    Object.hasOwn(value, "inputID") &&
    sseValue129(value["inputID"]) &&
    Object.hasOwn(value, "operationID") &&
    sseValue262(value["operationID"]) &&
    Object.hasOwn(value, "admittedAt") &&
    sseValue87(value["admittedAt"]) &&
    (!Object.hasOwn(value, "taskID") || sseValue2(value["taskID"])) &&
    (!Object.hasOwn(value, "taskRevision") || sseValue330(value["taskRevision"]))
  )
}

function sseValue890(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "delegationID") &&
    sseValue125(value["delegationID"]) &&
    Object.hasOwn(value, "turnID") &&
    sseValue334(value["turnID"]) &&
    Object.hasOwn(value, "participantID") &&
    sseValue126(value["participantID"]) &&
    Object.hasOwn(value, "deliveryOrigin") &&
    sseValue2(value["deliveryOrigin"]) &&
    Object.hasOwn(value, "senderParticipantID") &&
    sseValue126(value["senderParticipantID"]) &&
    Object.hasOwn(value, "attempt") &&
    sseValue184(value["attempt"]) &&
    Object.hasOwn(value, "childSessionID") &&
    sseValue11(value["childSessionID"]) &&
    Object.hasOwn(value, "inputID") &&
    sseValue129(value["inputID"])
  )
}

function sseValue891(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    (!Object.hasOwn(value, "owner") || sseValue2(value["owner"])) &&
    (!Object.hasOwn(value, "expiresAt") || sseValue87(value["expiresAt"])) &&
    Object.hasOwn(value, "attempts") &&
    sseValue6(value["attempts"]) &&
    (!Object.hasOwn(value, "nextAttemptAt") || sseValue87(value["nextAttemptAt"]))
  )
}

function sseValue892(value: unknown): boolean {
  return value === "conflict"
}

function sseValue893(value: unknown): boolean {
  return sseValue848(value) || sseValue224(value) || sseValue892(value) || sseValue511(value) || sseValue683(value)
}

function sseValue894(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue881(value["id"]) &&
    Object.hasOwn(value, "scheduleID") &&
    sseValue845(value["scheduleID"]) &&
    Object.hasOwn(value, "sessionID") &&
    sseValue11(value["sessionID"]) &&
    Object.hasOwn(value, "ruleRevision") &&
    sseValue330(value["ruleRevision"]) &&
    Object.hasOwn(value, "snapshot") &&
    sseValue882(value["snapshot"]) &&
    Object.hasOwn(value, "scheduledAt") &&
    sseValue87(value["scheduledAt"]) &&
    Object.hasOwn(value, "claimedAt") &&
    sseValue87(value["claimedAt"]) &&
    Object.hasOwn(value, "claimOwner") &&
    sseValue2(value["claimOwner"]) &&
    Object.hasOwn(value, "caughtUp") &&
    sseValue37(value["caughtUp"]) &&
    (!Object.hasOwn(value, "missedUntil") || sseValue87(value["missedUntil"])) &&
    Object.hasOwn(value, "status") &&
    sseValue888(value["status"]) &&
    (!Object.hasOwn(value, "cancelRequested") || sseValue37(value["cancelRequested"])) &&
    Object.hasOwn(value, "inputID") &&
    sseValue129(value["inputID"]) &&
    Object.hasOwn(value, "operationID") &&
    sseValue262(value["operationID"]) &&
    (!Object.hasOwn(value, "targetSessionID") || sseValue11(value["targetSessionID"])) &&
    (!Object.hasOwn(value, "taskID") || sseValue2(value["taskID"])) &&
    (!Object.hasOwn(value, "taskRevision") || sseValue330(value["taskRevision"])) &&
    (!Object.hasOwn(value, "admission") || sseValue889(value["admission"])) &&
    (!Object.hasOwn(value, "actorAgent") || sseValue2(value["actorAgent"])) &&
    (!Object.hasOwn(value, "receipt") || sseValue890(value["receipt"])) &&
    (!Object.hasOwn(value, "deliveryKey") || sseValue2(value["deliveryKey"])) &&
    (!Object.hasOwn(value, "legacyDelivery") || sseValue37(value["legacyDelivery"])) &&
    (!Object.hasOwn(value, "legacyClaim") || sseValue891(value["legacyClaim"])) &&
    (!Object.hasOwn(value, "goalID") || sseValue2(value["goalID"])) &&
    (!Object.hasOwn(value, "roundID") || sseValue2(value["roundID"])) &&
    (!Object.hasOwn(value, "goalInputID") || sseValue129(value["goalInputID"])) &&
    (!Object.hasOwn(value, "result") || sseValue689(value["result"])) &&
    (!Object.hasOwn(value, "output") || sseValue2(value["output"])) &&
    (!Object.hasOwn(value, "sourceSettlement") || sseValue893(value["sourceSettlement"])) &&
    (!Object.hasOwn(value, "error") || sseValue692(value["error"])) &&
    (!Object.hasOwn(value, "completedAt") || sseValue87(value["completedAt"])) &&
    Object.hasOwn(value, "createdAt") &&
    sseValue87(value["createdAt"]) &&
    Object.hasOwn(value, "updatedAt") &&
    sseValue87(value["updatedAt"])
  )
}

function sseValue895(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "sessionID") &&
    sseValue11(value["sessionID"]) &&
    Object.hasOwn(value, "occurrence") &&
    sseValue894(value["occurrence"])
  )
}

function sseValue896(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue885(value["type"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue895(value["data"])
  )
}

function sseValue897(value: unknown): boolean {
  return value === "schedule.rule.created"
}

function sseValue898(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue897(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue883(value["data"])
  )
}

function sseValue899(value: unknown): boolean {
  return value === "schedule.rule.changed"
}

function sseValue900(value: unknown): boolean {
  return sseValue864(value) || sseValue88(value)
}

function sseValue901(value: unknown): boolean {
  return sseValue875(value) || sseValue88(value)
}

function sseValue902(value: unknown): boolean {
  return sseValue87(value) || sseValue88(value)
}

function sseValue903(value: unknown): boolean {
  return sseValue881(value) || sseValue88(value)
}

function sseValue904(value: unknown): boolean {
  return sseValue11(value) || sseValue88(value)
}

function sseValue905(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    (!Object.hasOwn(value, "content") || sseValue2(value["content"])) &&
    (!Object.hasOwn(value, "dueAt") || sseValue87(value["dueAt"])) &&
    (!Object.hasOwn(value, "recurrence") || sseValue900(value["recurrence"])) &&
    (!Object.hasOwn(value, "timezone") || sseValue2(value["timezone"])) &&
    (!Object.hasOwn(value, "target") || sseValue901(value["target"])) &&
    (!Object.hasOwn(value, "executionPolicy") || sseValue879(value["executionPolicy"])) &&
    (!Object.hasOwn(value, "status") || sseValue880(value["status"])) &&
    (!Object.hasOwn(value, "nextDueAt") || sseValue902(value["nextDueAt"])) &&
    (!Object.hasOwn(value, "activeOccurrenceID") || sseValue903(value["activeOccurrenceID"])) &&
    (!Object.hasOwn(value, "boundTargetSessionID") || sseValue904(value["boundTargetSessionID"])) &&
    (!Object.hasOwn(value, "taskID") || sseValue710(value["taskID"])) &&
    (!Object.hasOwn(value, "error") || sseValue693(value["error"]))
  )
}

function sseValue906(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "sessionID") &&
    sseValue11(value["sessionID"]) &&
    Object.hasOwn(value, "scheduleID") &&
    sseValue845(value["scheduleID"]) &&
    Object.hasOwn(value, "revision") &&
    sseValue330(value["revision"]) &&
    Object.hasOwn(value, "change") &&
    sseValue905(value["change"])
  )
}

function sseValue907(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue899(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue906(value["data"])
  )
}

function sseValue908(value: unknown): boolean {
  return value === "schedule.occurrence.claimed"
}

function sseValue909(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue908(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue895(value["data"])
  )
}

function sseValue910(value: unknown): boolean {
  return value === "schedule.occurrence.changed"
}

function sseValue911(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    (!Object.hasOwn(value, "status") || sseValue888(value["status"])) &&
    (!Object.hasOwn(value, "cancelRequested") || sseValue37(value["cancelRequested"])) &&
    (!Object.hasOwn(value, "targetSessionID") || sseValue11(value["targetSessionID"])) &&
    (!Object.hasOwn(value, "taskID") || sseValue2(value["taskID"])) &&
    (!Object.hasOwn(value, "taskRevision") || sseValue330(value["taskRevision"])) &&
    (!Object.hasOwn(value, "admission") || sseValue889(value["admission"])) &&
    (!Object.hasOwn(value, "actorAgent") || sseValue2(value["actorAgent"])) &&
    (!Object.hasOwn(value, "receipt") || sseValue890(value["receipt"])) &&
    (!Object.hasOwn(value, "goalID") || sseValue2(value["goalID"])) &&
    (!Object.hasOwn(value, "roundID") || sseValue2(value["roundID"])) &&
    (!Object.hasOwn(value, "goalInputID") || sseValue129(value["goalInputID"])) &&
    (!Object.hasOwn(value, "result") || sseValue689(value["result"])) &&
    (!Object.hasOwn(value, "output") || sseValue2(value["output"])) &&
    (!Object.hasOwn(value, "sourceSettlement") || sseValue893(value["sourceSettlement"])) &&
    (!Object.hasOwn(value, "error") || sseValue693(value["error"])) &&
    (!Object.hasOwn(value, "completedAt") || sseValue87(value["completedAt"]))
  )
}

function sseValue912(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "sessionID") &&
    sseValue11(value["sessionID"]) &&
    Object.hasOwn(value, "occurrenceID") &&
    sseValue881(value["occurrenceID"]) &&
    Object.hasOwn(value, "change") &&
    sseValue911(value["change"])
  )
}

function sseValue913(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue910(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue912(value["data"])
  )
}

function sseValue914(value: unknown): boolean {
  return value === "filesystem.changed"
}

function sseValue915(value: unknown): boolean {
  return value === "add"
}

function sseValue916(value: unknown): boolean {
  return value === "change"
}

function sseValue917(value: unknown): boolean {
  return value === "unlink"
}

function sseValue918(value: unknown): boolean {
  return sseValue915(value) || sseValue916(value) || sseValue917(value)
}

function sseValue919(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "file") &&
    sseValue2(value["file"]) &&
    Object.hasOwn(value, "event") &&
    sseValue918(value["event"])
  )
}

function sseValue920(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue914(value["type"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue919(value["data"])
  )
}

function sseValue921(value: unknown): boolean {
  return value === "reference.updated"
}

function sseValue922(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue921(value["type"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue703(value["data"])
  )
}

function sseValue923(value: unknown): boolean {
  return value === "permission.asked"
}

function sseValue924(value: unknown): boolean {
  return typeof value === "string" && typeof value === "string" && value.startsWith("per")
}

function sseValue925(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "type") &&
    sseValue120(value["type"]) &&
    Object.hasOwn(value, "messageID") &&
    sseValue2(value["messageID"]) &&
    Object.hasOwn(value, "id") &&
    sseValue2(value["id"])
  )
}

function sseValue926(value: unknown): boolean {
  return value === "operation"
}

function sseValue927(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "type") &&
    sseValue926(value["type"]) &&
    Object.hasOwn(value, "sessionID") &&
    sseValue11(value["sessionID"]) &&
    Object.hasOwn(value, "operationID") &&
    sseValue262(value["operationID"])
  )
}

function sseValue928(value: unknown): boolean {
  return sseValue925(value) || sseValue927(value)
}

function sseValue929(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue924(value["id"]) &&
    Object.hasOwn(value, "sessionID") &&
    sseValue11(value["sessionID"]) &&
    Object.hasOwn(value, "action") &&
    sseValue2(value["action"]) &&
    Object.hasOwn(value, "resources") &&
    sseValue206(value["resources"]) &&
    (!Object.hasOwn(value, "save") || sseValue206(value["save"])) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    (!Object.hasOwn(value, "source") || sseValue928(value["source"])) &&
    (!Object.hasOwn(value, "message") || sseValue2(value["message"]))
  )
}

function sseValue930(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue923(value["type"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue929(value["data"])
  )
}

function sseValue931(value: unknown): boolean {
  return value === "permission.replied"
}

function sseValue932(value: unknown): boolean {
  return value === "once"
}

function sseValue933(value: unknown): boolean {
  return value === "always"
}

function sseValue934(value: unknown): boolean {
  return value === "reject"
}

function sseValue935(value: unknown): boolean {
  return sseValue932(value) || sseValue933(value) || sseValue934(value)
}

function sseValue936(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "sessionID") &&
    sseValue11(value["sessionID"]) &&
    Object.hasOwn(value, "requestID") &&
    sseValue924(value["requestID"]) &&
    Object.hasOwn(value, "reply") &&
    sseValue935(value["reply"])
  )
}

function sseValue937(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue931(value["type"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue936(value["data"])
  )
}

function sseValue938(value: unknown): boolean {
  return value === "plugin.updated"
}

function sseValue939(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue938(value["type"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue703(value["data"])
  )
}

function sseValue940(value: unknown): boolean {
  return value === "project.updated"
}

function sseValue941(value: unknown): boolean {
  return typeof value === "string" && typeof value === "string" && new RegExp("^[a-z][a-z0-9._-]*$", "u").test(value)
}

function sseValue942(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    (!Object.hasOwn(value, "url") || sseValue2(value["url"])) &&
    (!Object.hasOwn(value, "override") || sseValue2(value["override"])) &&
    (!Object.hasOwn(value, "color") || sseValue2(value["color"]))
  )
}

function sseValue943(value: unknown): boolean {
  return isSseRecord(value) && (!Object.hasOwn(value, "start") || sseValue2(value["start"]))
}

function sseValue944(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "created") &&
    sseValue6(value["created"]) &&
    Object.hasOwn(value, "updated") &&
    sseValue6(value["updated"]) &&
    Object.hasOwn(value, "active") &&
    sseValue6(value["active"])
  )
}

function sseValue945(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue2(value["id"]) &&
    Object.hasOwn(value, "canonical") &&
    sseValue2(value["canonical"]) &&
    (!Object.hasOwn(value, "vcs") || sseValue941(value["vcs"])) &&
    (!Object.hasOwn(value, "name") || sseValue2(value["name"])) &&
    (!Object.hasOwn(value, "icon") || sseValue942(value["icon"])) &&
    (!Object.hasOwn(value, "commands") || sseValue943(value["commands"])) &&
    Object.hasOwn(value, "time") &&
    sseValue944(value["time"]) &&
    Object.hasOwn(value, "sandboxes") &&
    sseValue206(value["sandboxes"])
  )
}

function sseValue946(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue940(value["type"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue945(value["data"])
  )
}

function sseValue947(value: unknown): boolean {
  return value === "worktree.updated"
}

function sseValue948(value: unknown): boolean {
  return isSseRecord(value) && Object.hasOwn(value, "projectID") && sseValue2(value["projectID"])
}

function sseValue949(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue947(value["type"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue948(value["data"])
  )
}

function sseValue950(value: unknown): boolean {
  return value === "worktree.resolved"
}

function sseValue951(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "projectID") &&
    sseValue2(value["projectID"]) &&
    Object.hasOwn(value, "directory") &&
    sseValue2(value["directory"]) &&
    Object.hasOwn(value, "previous") &&
    sseValue2(value["previous"]) &&
    (!Object.hasOwn(value, "adopted") || sseValue206(value["adopted"]))
  )
}

function sseValue952(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue950(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue951(value["data"])
  )
}

function sseValue953(value: unknown): boolean {
  return value === "command.updated"
}

function sseValue954(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue953(value["type"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue703(value["data"])
  )
}

function sseValue955(value: unknown): boolean {
  return value === "config.updated"
}

function sseValue956(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue955(value["type"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue703(value["data"])
  )
}

function sseValue957(value: unknown): boolean {
  return value === "skill.updated"
}

function sseValue958(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue957(value["type"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue703(value["data"])
  )
}

function sseValue959(value: unknown): boolean {
  return value === "pty.created"
}

function sseValue960(value: unknown): boolean {
  return typeof value === "string" && typeof value === "string" && value.startsWith("pty")
}

function sseValue961(value: unknown): boolean {
  return sseValue222(value) || sseValue391(value)
}

function sseValue962(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue960(value["id"]) &&
    Object.hasOwn(value, "title") &&
    sseValue2(value["title"]) &&
    Object.hasOwn(value, "command") &&
    sseValue2(value["command"]) &&
    Object.hasOwn(value, "args") &&
    sseValue206(value["args"]) &&
    Object.hasOwn(value, "cwd") &&
    sseValue2(value["cwd"]) &&
    Object.hasOwn(value, "status") &&
    sseValue961(value["status"]) &&
    Object.hasOwn(value, "pid") &&
    sseValue6(value["pid"]) &&
    (!Object.hasOwn(value, "exitCode") || sseValue6(value["exitCode"]))
  )
}

function sseValue963(value: unknown): boolean {
  return isSseRecord(value) && Object.hasOwn(value, "info") && sseValue962(value["info"])
}

function sseValue964(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue959(value["type"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue963(value["data"])
  )
}

function sseValue965(value: unknown): boolean {
  return value === "pty.updated"
}

function sseValue966(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue965(value["type"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue963(value["data"])
  )
}

function sseValue967(value: unknown): boolean {
  return value === "pty.exited"
}

function sseValue968(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue960(value["id"]) &&
    Object.hasOwn(value, "exitCode") &&
    sseValue6(value["exitCode"])
  )
}

function sseValue969(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue967(value["type"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue968(value["data"])
  )
}

function sseValue970(value: unknown): boolean {
  return value === "pty.deleted"
}

function sseValue971(value: unknown): boolean {
  return isSseRecord(value) && Object.hasOwn(value, "id") && sseValue960(value["id"])
}

function sseValue972(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue970(value["type"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue971(value["data"])
  )
}

function sseValue973(value: unknown): boolean {
  return value === "persistent-pty.added"
}

function sseValue974(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "cols") &&
    sseValue330(value["cols"]) &&
    Object.hasOwn(value, "rows") &&
    sseValue330(value["rows"])
  )
}

function sseValue975(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "head") &&
    sseValue6(value["head"]) &&
    Object.hasOwn(value, "tail") &&
    sseValue6(value["tail"])
  )
}

function sseValue976(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue960(value["id"]) &&
    Object.hasOwn(value, "title") &&
    sseValue2(value["title"]) &&
    Object.hasOwn(value, "command") &&
    sseValue2(value["command"]) &&
    Object.hasOwn(value, "args") &&
    sseValue206(value["args"]) &&
    Object.hasOwn(value, "cwd") &&
    sseValue2(value["cwd"]) &&
    Object.hasOwn(value, "status") &&
    sseValue961(value["status"]) &&
    Object.hasOwn(value, "pid") &&
    sseValue6(value["pid"]) &&
    (!Object.hasOwn(value, "exitCode") || sseValue6(value["exitCode"])) &&
    Object.hasOwn(value, "sessionID") &&
    sseValue11(value["sessionID"]) &&
    Object.hasOwn(value, "foregroundProcess") &&
    sseValue710(value["foregroundProcess"]) &&
    Object.hasOwn(value, "size") &&
    sseValue974(value["size"]) &&
    Object.hasOwn(value, "output") &&
    sseValue975(value["output"])
  )
}

function sseValue977(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "sessionID") &&
    sseValue11(value["sessionID"]) &&
    Object.hasOwn(value, "terminal") &&
    sseValue976(value["terminal"])
  )
}

function sseValue978(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue973(value["type"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue977(value["data"])
  )
}

function sseValue979(value: unknown): boolean {
  return value === "persistent-pty.removed"
}

function sseValue980(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "sessionID") &&
    sseValue11(value["sessionID"]) &&
    Object.hasOwn(value, "ptyID") &&
    sseValue960(value["ptyID"])
  )
}

function sseValue981(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue979(value["type"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue980(value["data"])
  )
}

function sseValue982(value: unknown): boolean {
  return value === "shell.created"
}

function sseValue983(value: unknown): boolean {
  return isSseRecord(value) && Object.hasOwn(value, "info") && sseValue396(value["info"])
}

function sseValue984(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue982(value["type"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue983(value["data"])
  )
}

function sseValue985(value: unknown): boolean {
  return value === "shell.exited"
}

function sseValue986(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue390(value["id"]) &&
    (!Object.hasOwn(value, "exit") || sseValue1(value["exit"])) &&
    Object.hasOwn(value, "status") &&
    sseValue394(value["status"])
  )
}

function sseValue987(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue985(value["type"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue986(value["data"])
  )
}

function sseValue988(value: unknown): boolean {
  return value === "shell.deleted"
}

function sseValue989(value: unknown): boolean {
  return isSseRecord(value) && Object.hasOwn(value, "id") && sseValue390(value["id"])
}

function sseValue990(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue988(value["type"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue989(value["data"])
  )
}

function sseValue991(value: unknown): boolean {
  return value === "form.created"
}

function sseValue992(value: unknown): boolean {
  return typeof value === "string" && typeof value === "string" && value.startsWith("frm_")
}

function sseValue993(value: unknown): boolean {
  return value === "eq"
}

function sseValue994(value: unknown): boolean {
  return value === "neq"
}

function sseValue995(value: unknown): boolean {
  return sseValue993(value) || sseValue994(value)
}

function sseValue996(value: unknown): boolean {
  return sseValue2(value) || sseValue87(value) || sseValue37(value)
}

function sseValue997(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "key") &&
    sseValue2(value["key"]) &&
    Object.hasOwn(value, "op") &&
    sseValue995(value["op"]) &&
    Object.hasOwn(value, "value") &&
    sseValue996(value["value"])
  )
}

function sseValue998(value: unknown): boolean {
  return isSseArray(value) && value.length >= 0 && value.slice(0).every(sseValue997)
}

function sseValue999(value: unknown): boolean {
  return value === "string"
}

function sseValue1000(value: unknown): boolean {
  return value === "email"
}

function sseValue1001(value: unknown): boolean {
  return value === "date"
}

function sseValue1002(value: unknown): boolean {
  return value === "date-time"
}

function sseValue1003(value: unknown): boolean {
  return sseValue1000(value) || sseValue155(value) || sseValue1001(value) || sseValue1002(value)
}

function sseValue1004(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "value") &&
    sseValue2(value["value"]) &&
    Object.hasOwn(value, "label") &&
    sseValue2(value["label"]) &&
    (!Object.hasOwn(value, "description") || sseValue2(value["description"]))
  )
}

function sseValue1005(value: unknown): boolean {
  return isSseArray(value) && value.length >= 0 && value.slice(0).every(sseValue1004)
}

function sseValue1006(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "key") &&
    sseValue2(value["key"]) &&
    (!Object.hasOwn(value, "title") || sseValue2(value["title"])) &&
    (!Object.hasOwn(value, "description") || sseValue2(value["description"])) &&
    (!Object.hasOwn(value, "required") || sseValue37(value["required"])) &&
    (!Object.hasOwn(value, "hidden") || sseValue37(value["hidden"])) &&
    (!Object.hasOwn(value, "when") || sseValue998(value["when"])) &&
    Object.hasOwn(value, "type") &&
    sseValue999(value["type"]) &&
    (!Object.hasOwn(value, "format") || sseValue1003(value["format"])) &&
    (!Object.hasOwn(value, "minLength") || sseValue6(value["minLength"])) &&
    (!Object.hasOwn(value, "maxLength") || sseValue6(value["maxLength"])) &&
    (!Object.hasOwn(value, "pattern") || sseValue2(value["pattern"])) &&
    (!Object.hasOwn(value, "placeholder") || sseValue2(value["placeholder"])) &&
    (!Object.hasOwn(value, "default") || sseValue2(value["default"])) &&
    (!Object.hasOwn(value, "options") || sseValue1005(value["options"])) &&
    (!Object.hasOwn(value, "custom") || sseValue37(value["custom"]))
  )
}

function sseValue1007(value: unknown): boolean {
  return value === "number"
}

function sseValue1008(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "key") &&
    sseValue2(value["key"]) &&
    (!Object.hasOwn(value, "title") || sseValue2(value["title"])) &&
    (!Object.hasOwn(value, "description") || sseValue2(value["description"])) &&
    (!Object.hasOwn(value, "required") || sseValue37(value["required"])) &&
    (!Object.hasOwn(value, "hidden") || sseValue37(value["hidden"])) &&
    (!Object.hasOwn(value, "when") || sseValue998(value["when"])) &&
    Object.hasOwn(value, "type") &&
    sseValue1007(value["type"]) &&
    (!Object.hasOwn(value, "minimum") || sseValue87(value["minimum"])) &&
    (!Object.hasOwn(value, "maximum") || sseValue87(value["maximum"])) &&
    (!Object.hasOwn(value, "default") || sseValue87(value["default"]))
  )
}

function sseValue1009(value: unknown): boolean {
  return value === "integer"
}

function sseValue1010(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "key") &&
    sseValue2(value["key"]) &&
    (!Object.hasOwn(value, "title") || sseValue2(value["title"])) &&
    (!Object.hasOwn(value, "description") || sseValue2(value["description"])) &&
    (!Object.hasOwn(value, "required") || sseValue37(value["required"])) &&
    (!Object.hasOwn(value, "hidden") || sseValue37(value["hidden"])) &&
    (!Object.hasOwn(value, "when") || sseValue998(value["when"])) &&
    Object.hasOwn(value, "type") &&
    sseValue1009(value["type"]) &&
    (!Object.hasOwn(value, "minimum") || sseValue87(value["minimum"])) &&
    (!Object.hasOwn(value, "maximum") || sseValue87(value["maximum"])) &&
    (!Object.hasOwn(value, "default") || sseValue87(value["default"]))
  )
}

function sseValue1011(value: unknown): boolean {
  return value === "boolean"
}

function sseValue1012(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "key") &&
    sseValue2(value["key"]) &&
    (!Object.hasOwn(value, "title") || sseValue2(value["title"])) &&
    (!Object.hasOwn(value, "description") || sseValue2(value["description"])) &&
    (!Object.hasOwn(value, "required") || sseValue37(value["required"])) &&
    (!Object.hasOwn(value, "hidden") || sseValue37(value["hidden"])) &&
    (!Object.hasOwn(value, "when") || sseValue998(value["when"])) &&
    Object.hasOwn(value, "type") &&
    sseValue1011(value["type"]) &&
    (!Object.hasOwn(value, "default") || sseValue37(value["default"]))
  )
}

function sseValue1013(value: unknown): boolean {
  return value === "multiselect"
}

function sseValue1014(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "key") &&
    sseValue2(value["key"]) &&
    (!Object.hasOwn(value, "title") || sseValue2(value["title"])) &&
    (!Object.hasOwn(value, "description") || sseValue2(value["description"])) &&
    (!Object.hasOwn(value, "required") || sseValue37(value["required"])) &&
    (!Object.hasOwn(value, "hidden") || sseValue37(value["hidden"])) &&
    (!Object.hasOwn(value, "when") || sseValue998(value["when"])) &&
    Object.hasOwn(value, "type") &&
    sseValue1013(value["type"]) &&
    Object.hasOwn(value, "options") &&
    sseValue1005(value["options"]) &&
    (!Object.hasOwn(value, "minItems") || sseValue6(value["minItems"])) &&
    (!Object.hasOwn(value, "maxItems") || sseValue6(value["maxItems"])) &&
    (!Object.hasOwn(value, "custom") || sseValue37(value["custom"])) &&
    (!Object.hasOwn(value, "default") || sseValue206(value["default"]))
  )
}

function sseValue1015(value: unknown): boolean {
  return value === "external"
}

function sseValue1016(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "key") &&
    sseValue2(value["key"]) &&
    Object.hasOwn(value, "type") &&
    sseValue1015(value["type"]) &&
    Object.hasOwn(value, "url") &&
    sseValue2(value["url"]) &&
    (!Object.hasOwn(value, "title") || sseValue2(value["title"])) &&
    (!Object.hasOwn(value, "description") || sseValue2(value["description"]))
  )
}

function sseValue1017(value: unknown): boolean {
  return (
    sseValue1006(value) ||
    sseValue1008(value) ||
    sseValue1010(value) ||
    sseValue1012(value) ||
    sseValue1014(value) ||
    sseValue1016(value)
  )
}

function sseValue1018(value: unknown): boolean {
  return isSseArray(value) && value.length >= 1 && sseValue1017(value[0]) && value.slice(1).every(sseValue1017)
}

function sseValue1019(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue992(value["id"]) &&
    Object.hasOwn(value, "sessionID") &&
    sseValue2(value["sessionID"]) &&
    Object.hasOwn(value, "title") &&
    sseValue2(value["title"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "fields") &&
    sseValue1018(value["fields"])
  )
}

function sseValue1020(value: unknown): boolean {
  return isSseRecord(value) && Object.hasOwn(value, "form") && sseValue1019(value["form"])
}

function sseValue1021(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue991(value["type"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue1020(value["data"])
  )
}

function sseValue1022(value: unknown): boolean {
  return value === "form.replied"
}

function sseValue1023(value: unknown): boolean {
  return sseValue2(value) || sseValue87(value) || sseValue37(value) || sseValue206(value)
}

function sseValue1024(value: unknown): boolean {
  return isSseRecord(value) && Object.entries(value).every(([key, item]) => !sseValue2(key) || sseValue1023(item))
}

function sseValue1025(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue992(value["id"]) &&
    Object.hasOwn(value, "sessionID") &&
    sseValue2(value["sessionID"]) &&
    Object.hasOwn(value, "answer") &&
    sseValue1024(value["answer"])
  )
}

function sseValue1026(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue1022(value["type"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue1025(value["data"])
  )
}

function sseValue1027(value: unknown): boolean {
  return value === "form.cancelled"
}

function sseValue1028(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue992(value["id"]) &&
    Object.hasOwn(value, "sessionID") &&
    sseValue2(value["sessionID"])
  )
}

function sseValue1029(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue1027(value["type"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue1028(value["data"])
  )
}

function sseValue1030(value: unknown): boolean {
  return value === "workflow.run.updated"
}

function sseValue1031(value: unknown): boolean {
  return value === "cancelling"
}

function sseValue1032(value: unknown): boolean {
  return value === "partial_success"
}

function sseValue1033(value: unknown): boolean {
  return (
    sseValue848(value) ||
    sseValue222(value) ||
    sseValue1031(value) ||
    sseValue224(value) ||
    sseValue1032(value) ||
    sseValue204(value) ||
    sseValue511(value) ||
    sseValue675(value)
  )
}

function sseValue1034(value: unknown): boolean {
  return typeof value === "number" && Number.isSafeInteger(value) && typeof value === "number" && value >= 1
}

function sseValue1035(value: unknown): boolean {
  return value === "invalid_branch_output"
}

function sseValue1036(value: unknown): boolean {
  return value === "step_timeout"
}

function sseValue1037(value: unknown): boolean {
  return value === "step_failed"
}

function sseValue1038(value: unknown): boolean {
  return value === "step_cancelled"
}

function sseValue1039(value: unknown): boolean {
  return value === "max_attempts_exceeded"
}

function sseValue1040(value: unknown): boolean {
  return value === "custom_mode_disabled"
}

function sseValue1041(value: unknown): boolean {
  return value === "agent_not_allowed"
}

function sseValue1042(value: unknown): boolean {
  return value === "executor_unavailable"
}

function sseValue1043(value: unknown): boolean {
  return value === "root_handoff_failed"
}

function sseValue1044(value: unknown): boolean {
  return value === "execution_unknown"
}

function sseValue1045(value: unknown): boolean {
  return value === "unknown_error"
}

function sseValue1046(value: unknown): boolean {
  return (
    sseValue1035(value) ||
    sseValue1036(value) ||
    sseValue1037(value) ||
    sseValue1038(value) ||
    sseValue1039(value) ||
    sseValue1040(value) ||
    sseValue1041(value) ||
    sseValue1042(value) ||
    sseValue1043(value) ||
    sseValue1044(value) ||
    sseValue1045(value)
  )
}

function sseValue1047(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "runID") &&
    sseValue2(value["runID"]) &&
    Object.hasOwn(value, "sessionID") &&
    sseValue2(value["sessionID"]) &&
    Object.hasOwn(value, "status") &&
    sseValue1033(value["status"]) &&
    Object.hasOwn(value, "revision") &&
    sseValue1034(value["revision"]) &&
    (!Object.hasOwn(value, "currentStepId") || sseValue2(value["currentStepId"])) &&
    (!Object.hasOwn(value, "errorCategory") || sseValue1046(value["errorCategory"])) &&
    Object.hasOwn(value, "timeUpdated") &&
    sseValue1(value["timeUpdated"])
  )
}

function sseValue1048(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue1030(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue1047(value["data"])
  )
}

function sseValue1049(value: unknown): boolean {
  return value === "delegation.created"
}

function sseValue1050(value: unknown): boolean {
  return (
    typeof value === "string" &&
    (typeof value === "string" || isSseArray(value) || isSseRecord(value)) &&
    typeof value.length === "number" &&
    value.length >= 1 &&
    (typeof value === "string" || isSseArray(value) || isSseRecord(value)) &&
    typeof value.length === "number" &&
    value.length <= 255
  )
}

function sseValue1051(value: unknown): boolean {
  return value === "draft"
}

function sseValue1052(value: unknown): boolean {
  return value === "waiting_review"
}

function sseValue1053(value: unknown): boolean {
  return value === "changes_requested"
}

function sseValue1054(value: unknown): boolean {
  return value === "approved"
}

function sseValue1055(value: unknown): boolean {
  return value === "closing"
}

function sseValue1056(value: unknown): boolean {
  return value === "archived"
}

function sseValue1057(value: unknown): boolean {
  return (
    sseValue1051(value) ||
    sseValue222(value) ||
    sseValue1052(value) ||
    sseValue1053(value) ||
    sseValue1054(value) ||
    sseValue204(value) ||
    sseValue675(value) ||
    sseValue1055(value) ||
    sseValue224(value) ||
    sseValue1056(value) ||
    sseValue511(value)
  )
}

function sseValue1058(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "delegationID") &&
    sseValue125(value["delegationID"]) &&
    Object.hasOwn(value, "parentSessionID") &&
    sseValue11(value["parentSessionID"]) &&
    (!Object.hasOwn(value, "metaAgentID") || sseValue2(value["metaAgentID"])) &&
    Object.hasOwn(value, "title") &&
    sseValue1050(value["title"]) &&
    Object.hasOwn(value, "status") &&
    sseValue1057(value["status"]) &&
    Object.hasOwn(value, "timestamp") &&
    sseValue87(value["timestamp"])
  )
}

function sseValue1059(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue1049(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue1058(value["data"])
  )
}

function sseValue1060(value: unknown): boolean {
  return value === "delegation.participant_added"
}

function sseValue1061(value: unknown): boolean {
  return value === "implementer"
}

function sseValue1062(value: unknown): boolean {
  return value === "reviewer"
}

function sseValue1063(value: unknown): boolean {
  return value === "approver"
}

function sseValue1064(value: unknown): boolean {
  return value === "observer"
}

function sseValue1065(value: unknown): boolean {
  return sseValue1061(value) || sseValue1062(value) || sseValue1063(value) || sseValue1064(value)
}

function sseValue1066(value: unknown): boolean {
  return value === "fresh"
}

function sseValue1067(value: unknown): boolean {
  return value === "fork"
}

function sseValue1068(value: unknown): boolean {
  return sseValue1066(value) || sseValue1067(value)
}

function sseValue1069(value: unknown): boolean {
  return value === "provisioning"
}

function sseValue1070(value: unknown): boolean {
  return value === "closed"
}

function sseValue1071(value: unknown): boolean {
  return sseValue1069(value) || sseValue187(value) || sseValue204(value) || sseValue1070(value)
}

function sseValue1072(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "delegationID") &&
    sseValue125(value["delegationID"]) &&
    Object.hasOwn(value, "participantID") &&
    sseValue126(value["participantID"]) &&
    Object.hasOwn(value, "provider") &&
    sseValue81(value["provider"]) &&
    Object.hasOwn(value, "target") &&
    sseValue81(value["target"]) &&
    Object.hasOwn(value, "role") &&
    sseValue1065(value["role"]) &&
    Object.hasOwn(value, "context") &&
    sseValue1068(value["context"]) &&
    Object.hasOwn(value, "phase") &&
    sseValue1071(value["phase"]) &&
    (!Object.hasOwn(value, "childSessionID") || sseValue11(value["childSessionID"])) &&
    (!Object.hasOwn(value, "executor") || sseValue123(value["executor"])) &&
    (!Object.hasOwn(value, "externalThreadID") || sseValue2(value["externalThreadID"])) &&
    Object.hasOwn(value, "timestamp") &&
    sseValue87(value["timestamp"])
  )
}

function sseValue1073(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue1060(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue1072(value["data"])
  )
}

function sseValue1074(value: unknown): boolean {
  return value === "delegation.participant_bound"
}

function sseValue1075(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "delegationID") &&
    sseValue125(value["delegationID"]) &&
    Object.hasOwn(value, "participantID") &&
    sseValue126(value["participantID"]) &&
    (!Object.hasOwn(value, "childSessionID") || sseValue11(value["childSessionID"])) &&
    (!Object.hasOwn(value, "externalThreadID") || sseValue81(value["externalThreadID"])) &&
    Object.hasOwn(value, "timestamp") &&
    sseValue87(value["timestamp"])
  )
}

function sseValue1076(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue1074(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue1075(value["data"])
  )
}

function sseValue1077(value: unknown): boolean {
  return value === "delegation.participant_interrupted"
}

function sseValue1078(value: unknown): boolean {
  return (
    typeof value === "string" &&
    (typeof value === "string" || isSseArray(value) || isSseRecord(value)) &&
    typeof value.length === "number" &&
    value.length <= 1000
  )
}

function sseValue1079(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "delegationID") &&
    sseValue125(value["delegationID"]) &&
    Object.hasOwn(value, "participantID") &&
    sseValue126(value["participantID"]) &&
    (!Object.hasOwn(value, "reason") || sseValue1078(value["reason"])) &&
    Object.hasOwn(value, "timestamp") &&
    sseValue87(value["timestamp"])
  )
}

function sseValue1080(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue1077(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue1079(value["data"])
  )
}

function sseValue1081(value: unknown): boolean {
  return value === "delegation.participant_closed"
}

function sseValue1082(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue1081(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue1079(value["data"])
  )
}

function sseValue1083(value: unknown): boolean {
  return value === "delegation.turn_admitted"
}

function sseValue1084(value: unknown): boolean {
  return value === "evidence"
}

function sseValue1085(value: unknown): boolean {
  return value === "review"
}

function sseValue1086(value: unknown): boolean {
  return value === "repair"
}

function sseValue1087(value: unknown): boolean {
  return sseValue124(value) || sseValue1084(value) || sseValue1085(value) || sseValue1086(value) || sseValue471(value)
}

function sseValue1088(value: unknown): boolean {
  return (
    typeof value === "string" &&
    (typeof value === "string" || isSseArray(value) || isSseRecord(value)) &&
    typeof value.length === "number" &&
    value.length <= 1024
  )
}

function sseValue1089(value: unknown): boolean {
  return typeof value === "string" && typeof value === "string" && new RegExp("^rev_[a-f0-9]{64}$", "").test(value)
}

function sseValue1090(value: unknown): boolean {
  return isSseArray(value) && value.length >= 0 && value.slice(0).every(sseValue126)
}

function sseValue1091(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "delegationID") &&
    sseValue125(value["delegationID"]) &&
    Object.hasOwn(value, "turnID") &&
    sseValue334(value["turnID"]) &&
    Object.hasOwn(value, "seq") &&
    sseValue6(value["seq"]) &&
    Object.hasOwn(value, "kind") &&
    sseValue1087(value["kind"]) &&
    (!Object.hasOwn(value, "promptSummary") || sseValue1088(value["promptSummary"])) &&
    (!Object.hasOwn(value, "evidenceDigest") || sseValue2(value["evidenceDigest"])) &&
    (!Object.hasOwn(value, "revisionDigest") || sseValue1089(value["revisionDigest"])) &&
    Object.hasOwn(value, "participantIDs") &&
    sseValue1090(value["participantIDs"]) &&
    Object.hasOwn(value, "delivery") &&
    sseValue310(value["delivery"]) &&
    Object.hasOwn(value, "timestamp") &&
    sseValue87(value["timestamp"])
  )
}

function sseValue1092(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue1083(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue1091(value["data"])
  )
}

function sseValue1093(value: unknown): boolean {
  return value === "delegation.turn_appended"
}

function sseValue1094(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue1093(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue1091(value["data"])
  )
}

function sseValue1095(value: unknown): boolean {
  return value === "delegation.delivery_admitted"
}

function sseValue1096(value: unknown): boolean {
  return (
    typeof value === "string" &&
    (typeof value === "string" || isSseArray(value) || isSseRecord(value)) &&
    typeof value.length === "number" &&
    value.length >= 1 &&
    (typeof value === "string" || isSseArray(value) || isSseRecord(value)) &&
    typeof value.length === "number" &&
    value.length <= 512
  )
}

function sseValue1097(value: unknown): boolean {
  return value === "queued"
}

function sseValue1098(value: unknown): boolean {
  return sseValue220(value) || sseValue1097(value)
}

function sseValue1099(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "delegationID") &&
    sseValue125(value["delegationID"]) &&
    Object.hasOwn(value, "turnID") &&
    sseValue334(value["turnID"]) &&
    Object.hasOwn(value, "participantID") &&
    sseValue126(value["participantID"]) &&
    Object.hasOwn(value, "deliveryOrigin") &&
    sseValue1096(value["deliveryOrigin"]) &&
    Object.hasOwn(value, "senderParticipantID") &&
    sseValue126(value["senderParticipantID"]) &&
    Object.hasOwn(value, "attempt") &&
    sseValue1034(value["attempt"]) &&
    Object.hasOwn(value, "status") &&
    sseValue1098(value["status"]) &&
    Object.hasOwn(value, "timestamp") &&
    sseValue87(value["timestamp"])
  )
}

function sseValue1100(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue1095(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue1099(value["data"])
  )
}

function sseValue1101(value: unknown): boolean {
  return value === "delegation.delivery_started"
}

function sseValue1102(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "delegationID") &&
    sseValue125(value["delegationID"]) &&
    Object.hasOwn(value, "turnID") &&
    sseValue334(value["turnID"]) &&
    Object.hasOwn(value, "participantID") &&
    sseValue126(value["participantID"]) &&
    Object.hasOwn(value, "deliveryOrigin") &&
    sseValue1096(value["deliveryOrigin"]) &&
    Object.hasOwn(value, "senderParticipantID") &&
    sseValue126(value["senderParticipantID"]) &&
    Object.hasOwn(value, "attempt") &&
    sseValue1034(value["attempt"]) &&
    Object.hasOwn(value, "timestamp") &&
    sseValue87(value["timestamp"])
  )
}

function sseValue1103(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue1101(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue1102(value["data"])
  )
}

function sseValue1104(value: unknown): boolean {
  return value === "delegation.delivery_completed"
}

function sseValue1105(value: unknown): boolean {
  return (
    typeof value === "string" &&
    (typeof value === "string" || isSseArray(value) || isSseRecord(value)) &&
    typeof value.length === "number" &&
    value.length <= 4096
  )
}

function sseValue1106(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "delegationID") &&
    sseValue125(value["delegationID"]) &&
    Object.hasOwn(value, "turnID") &&
    sseValue334(value["turnID"]) &&
    Object.hasOwn(value, "participantID") &&
    sseValue126(value["participantID"]) &&
    Object.hasOwn(value, "deliveryOrigin") &&
    sseValue1096(value["deliveryOrigin"]) &&
    Object.hasOwn(value, "senderParticipantID") &&
    sseValue126(value["senderParticipantID"]) &&
    Object.hasOwn(value, "attempt") &&
    sseValue1034(value["attempt"]) &&
    (!Object.hasOwn(value, "externalTurnID") || sseValue2(value["externalTurnID"])) &&
    (!Object.hasOwn(value, "summary") || sseValue1105(value["summary"])) &&
    Object.hasOwn(value, "timestamp") &&
    sseValue87(value["timestamp"])
  )
}

function sseValue1107(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue1104(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue1106(value["data"])
  )
}

function sseValue1108(value: unknown): boolean {
  return value === "delegation.delivery_failed"
}

function sseValue1109(value: unknown): boolean {
  return (
    typeof value === "string" &&
    (typeof value === "string" || isSseArray(value) || isSseRecord(value)) &&
    typeof value.length === "number" &&
    value.length <= 256
  )
}

function sseValue1110(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "delegationID") &&
    sseValue125(value["delegationID"]) &&
    Object.hasOwn(value, "turnID") &&
    sseValue334(value["turnID"]) &&
    Object.hasOwn(value, "participantID") &&
    sseValue126(value["participantID"]) &&
    Object.hasOwn(value, "deliveryOrigin") &&
    sseValue1096(value["deliveryOrigin"]) &&
    Object.hasOwn(value, "senderParticipantID") &&
    sseValue126(value["senderParticipantID"]) &&
    Object.hasOwn(value, "attempt") &&
    sseValue1034(value["attempt"]) &&
    (!Object.hasOwn(value, "errorCode") || sseValue1109(value["errorCode"])) &&
    (!Object.hasOwn(value, "summary") || sseValue1105(value["summary"])) &&
    Object.hasOwn(value, "timestamp") &&
    sseValue87(value["timestamp"])
  )
}

function sseValue1111(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue1108(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue1110(value["data"])
  )
}

function sseValue1112(value: unknown): boolean {
  return value === "delegation.delivery_cancelled"
}

function sseValue1113(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "delegationID") &&
    sseValue125(value["delegationID"]) &&
    Object.hasOwn(value, "turnID") &&
    sseValue334(value["turnID"]) &&
    Object.hasOwn(value, "participantID") &&
    sseValue126(value["participantID"]) &&
    Object.hasOwn(value, "deliveryOrigin") &&
    sseValue1096(value["deliveryOrigin"]) &&
    Object.hasOwn(value, "senderParticipantID") &&
    sseValue126(value["senderParticipantID"]) &&
    Object.hasOwn(value, "attempt") &&
    sseValue1034(value["attempt"]) &&
    (!Object.hasOwn(value, "summary") || sseValue1105(value["summary"])) &&
    Object.hasOwn(value, "timestamp") &&
    sseValue87(value["timestamp"])
  )
}

function sseValue1114(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue1112(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue1113(value["data"])
  )
}

function sseValue1115(value: unknown): boolean {
  return value === "delegation.delivery_recovery_required"
}

function sseValue1116(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue1115(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue1110(value["data"])
  )
}

function sseValue1117(value: unknown): boolean {
  return value === "delegation.revision_recorded"
}

function sseValue1118(value: unknown): boolean {
  return (
    typeof value === "string" &&
    (typeof value === "string" || isSseArray(value) || isSseRecord(value)) &&
    typeof value.length === "number" &&
    value.length >= 1 &&
    (typeof value === "string" || isSseArray(value) || isSseRecord(value)) &&
    typeof value.length === "number" &&
    value.length <= 100
  )
}

function sseValue1119(value: unknown): boolean {
  return value === "no_change"
}

function sseValue1120(value: unknown): boolean {
  return value === "no_code_change"
}

function sseValue1121(value: unknown): boolean {
  return value === "formatting_only"
}

function sseValue1122(value: unknown): boolean {
  return value === "rework"
}

function sseValue1123(value: unknown): boolean {
  return sseValue1119(value) || sseValue1120(value) || sseValue1121(value) || sseValue1122(value)
}

function sseValue1124(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "delegationID") &&
    sseValue125(value["delegationID"]) &&
    Object.hasOwn(value, "turnID") &&
    sseValue334(value["turnID"]) &&
    Object.hasOwn(value, "participantID") &&
    sseValue126(value["participantID"]) &&
    Object.hasOwn(value, "commitSha") &&
    sseValue1118(value["commitSha"]) &&
    Object.hasOwn(value, "revisionDigest") &&
    sseValue1089(value["revisionDigest"]) &&
    Object.hasOwn(value, "changeKind") &&
    sseValue1123(value["changeKind"]) &&
    (!Object.hasOwn(value, "diffSummary") || sseValue1078(value["diffSummary"])) &&
    Object.hasOwn(value, "timestamp") &&
    sseValue87(value["timestamp"])
  )
}

function sseValue1125(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue1117(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue1124(value["data"])
  )
}

function sseValue1126(value: unknown): boolean {
  return value === "delegation.review_approved"
}

function sseValue1127(value: unknown): boolean {
  return value === "blocking"
}

function sseValue1128(value: unknown): boolean {
  return value === "major"
}

function sseValue1129(value: unknown): boolean {
  return value === "minor"
}

function sseValue1130(value: unknown): boolean {
  return value === "note"
}

function sseValue1131(value: unknown): boolean {
  return sseValue1127(value) || sseValue1128(value) || sseValue1129(value) || sseValue1130(value)
}

function sseValue1132(value: unknown): boolean {
  return (
    typeof value === "string" &&
    (typeof value === "string" || isSseArray(value) || isSseRecord(value)) &&
    typeof value.length === "number" &&
    value.length >= 1 &&
    (typeof value === "string" || isSseArray(value) || isSseRecord(value)) &&
    typeof value.length === "number" &&
    value.length <= 2048
  )
}

function sseValue1133(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    (!Object.hasOwn(value, "file") || sseValue1088(value["file"])) &&
    (!Object.hasOwn(value, "line") || sseValue6(value["line"])) &&
    Object.hasOwn(value, "severity") &&
    sseValue1131(value["severity"]) &&
    Object.hasOwn(value, "summary") &&
    sseValue1132(value["summary"]) &&
    (!Object.hasOwn(value, "message") || sseValue1105(value["message"]))
  )
}

function sseValue1134(value: unknown): boolean {
  return (
    isSseArray(value) &&
    value.length >= 0 &&
    value.slice(0).every(sseValue1133) &&
    (typeof value === "string" || isSseArray(value) || isSseRecord(value)) &&
    typeof value.length === "number" &&
    value.length <= 100
  )
}

function sseValue1135(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "delegationID") &&
    sseValue125(value["delegationID"]) &&
    Object.hasOwn(value, "turnID") &&
    sseValue334(value["turnID"]) &&
    Object.hasOwn(value, "participantID") &&
    sseValue126(value["participantID"]) &&
    Object.hasOwn(value, "reviewedRevisionDigest") &&
    sseValue1089(value["reviewedRevisionDigest"]) &&
    Object.hasOwn(value, "findings") &&
    sseValue1134(value["findings"]) &&
    (!Object.hasOwn(value, "summary") || sseValue1105(value["summary"])) &&
    Object.hasOwn(value, "timestamp") &&
    sseValue87(value["timestamp"])
  )
}

function sseValue1136(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue1126(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue1135(value["data"])
  )
}

function sseValue1137(value: unknown): boolean {
  return value === "delegation.review_changes_requested"
}

function sseValue1138(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue1137(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue1135(value["data"])
  )
}

function sseValue1139(value: unknown): boolean {
  return value === "delegation.review_rejected"
}

function sseValue1140(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue1139(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue1135(value["data"])
  )
}

function sseValue1141(value: unknown): boolean {
  return value === "delegation.rejection_retracted"
}

function sseValue1142(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "delegationID") &&
    sseValue125(value["delegationID"]) &&
    (!Object.hasOwn(value, "participantID") || sseValue126(value["participantID"])) &&
    Object.hasOwn(value, "reason") &&
    sseValue1078(value["reason"]) &&
    Object.hasOwn(value, "timestamp") &&
    sseValue87(value["timestamp"])
  )
}

function sseValue1143(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue1141(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue1142(value["data"])
  )
}

function sseValue1144(value: unknown): boolean {
  return value === "delegation.closing"
}

function sseValue1145(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "delegationID") &&
    sseValue125(value["delegationID"]) &&
    (!Object.hasOwn(value, "reason") || sseValue1078(value["reason"])) &&
    Object.hasOwn(value, "timestamp") &&
    sseValue87(value["timestamp"])
  )
}

function sseValue1146(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue1144(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue1145(value["data"])
  )
}

function sseValue1147(value: unknown): boolean {
  return value === "delegation.completed"
}

function sseValue1148(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "delegationID") &&
    sseValue125(value["delegationID"]) &&
    (!Object.hasOwn(value, "summary") || sseValue1105(value["summary"])) &&
    Object.hasOwn(value, "timestamp") &&
    sseValue87(value["timestamp"])
  )
}

function sseValue1149(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue1147(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue1148(value["data"])
  )
}

function sseValue1150(value: unknown): boolean {
  return value === "delegation.cancelled"
}

function sseValue1151(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue1150(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue1145(value["data"])
  )
}

function sseValue1152(value: unknown): boolean {
  return value === "delegation.archived"
}

function sseValue1153(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "delegationID") &&
    sseValue125(value["delegationID"]) &&
    Object.hasOwn(value, "timestamp") &&
    sseValue87(value["timestamp"])
  )
}

function sseValue1154(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue1152(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue1153(value["data"])
  )
}

function sseValue1155(value: unknown): boolean {
  return value === "delegation.unarchived"
}

function sseValue1156(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue1155(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue1153(value["data"])
  )
}

function sseValue1157(value: unknown): boolean {
  return value === "delegation.forked"
}

function sseValue1158(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "delegationID") &&
    sseValue125(value["delegationID"]) &&
    Object.hasOwn(value, "forkedDelegationID") &&
    sseValue125(value["forkedDelegationID"]) &&
    (!Object.hasOwn(value, "reason") || sseValue1078(value["reason"])) &&
    Object.hasOwn(value, "timestamp") &&
    sseValue87(value["timestamp"])
  )
}

function sseValue1159(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue1157(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue1158(value["data"])
  )
}

function sseValue1160(value: unknown): boolean {
  return value === "task.updated"
}

function sseValue1161(value: unknown): boolean {
  return value === "in_progress"
}

function sseValue1162(value: unknown): boolean {
  return value === "scheduled"
}

function sseValue1163(value: unknown): boolean {
  return (
    sseValue848(value) ||
    sseValue1161(value) ||
    sseValue224(value) ||
    sseValue511(value) ||
    sseValue1162(value) ||
    sseValue204(value)
  )
}

function sseValue1164(value: unknown): boolean {
  return value === "high"
}

function sseValue1165(value: unknown): boolean {
  return value === "medium"
}

function sseValue1166(value: unknown): boolean {
  return value === "low"
}

function sseValue1167(value: unknown): boolean {
  return sseValue1164(value) || sseValue1165(value) || sseValue1166(value)
}

function sseValue1168(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue2(value["id"]) &&
    Object.hasOwn(value, "content") &&
    sseValue2(value["content"]) &&
    Object.hasOwn(value, "status") &&
    sseValue1163(value["status"]) &&
    Object.hasOwn(value, "priority") &&
    sseValue1167(value["priority"]) &&
    Object.hasOwn(value, "sessionID") &&
    sseValue2(value["sessionID"]) &&
    (!Object.hasOwn(value, "parentID") || sseValue2(value["parentID"])) &&
    (!Object.hasOwn(value, "outputDigest") || sseValue2(value["outputDigest"])) &&
    (!Object.hasOwn(value, "agentID") || sseValue2(value["agentID"])) &&
    (!Object.hasOwn(value, "scheduledAt") || sseValue87(value["scheduledAt"])) &&
    (!Object.hasOwn(value, "recurrence") || sseValue864(value["recurrence"])) &&
    (!Object.hasOwn(value, "nextRun") || sseValue87(value["nextRun"])) &&
    (!Object.hasOwn(value, "spawnedFrom") || sseValue2(value["spawnedFrom"])) &&
    (!Object.hasOwn(value, "dependsOn") || sseValue206(value["dependsOn"])) &&
    (!Object.hasOwn(value, "operationRef") || sseValue263(value["operationRef"])) &&
    Object.hasOwn(value, "revision") &&
    sseValue87(value["revision"]) &&
    Object.hasOwn(value, "createdAt") &&
    sseValue87(value["createdAt"]) &&
    Object.hasOwn(value, "updatedAt") &&
    sseValue87(value["updatedAt"])
  )
}

function sseValue1169(value: unknown): boolean {
  return isSseArray(value) && value.length >= 0 && value.slice(0).every(sseValue1168)
}

function sseValue1170(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "sessionID") &&
    sseValue11(value["sessionID"]) &&
    Object.hasOwn(value, "tasks") &&
    sseValue1169(value["tasks"])
  )
}

function sseValue1171(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue1160(value["type"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue1170(value["data"])
  )
}

function sseValue1172(value: unknown): boolean {
  return value === "todo.updated"
}

function sseValue1173(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "content") &&
    sseValue2(value["content"]) &&
    Object.hasOwn(value, "status") &&
    sseValue2(value["status"]) &&
    Object.hasOwn(value, "priority") &&
    sseValue2(value["priority"])
  )
}

function sseValue1174(value: unknown): boolean {
  return isSseArray(value) && value.length >= 0 && value.slice(0).every(sseValue1173)
}

function sseValue1175(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "sessionID") &&
    sseValue11(value["sessionID"]) &&
    Object.hasOwn(value, "todos") &&
    sseValue1174(value["todos"])
  )
}

function sseValue1176(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue1172(value["type"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue1175(value["data"])
  )
}

function sseValue1177(value: unknown): boolean {
  return value === "task.progress"
}

function sseValue1178(value: unknown): boolean {
  return value === "thinking"
}

function sseValue1179(value: unknown): boolean {
  return sseValue1178(value) || sseValue241(value) || sseValue120(value) || sseValue668(value)
}

function sseValue1180(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "sessionID") &&
    sseValue11(value["sessionID"]) &&
    Object.hasOwn(value, "taskID") &&
    sseValue2(value["taskID"]) &&
    Object.hasOwn(value, "phase") &&
    sseValue1179(value["phase"]) &&
    (!Object.hasOwn(value, "progress") || sseValue87(value["progress"])) &&
    (!Object.hasOwn(value, "current") || sseValue87(value["current"])) &&
    (!Object.hasOwn(value, "total") || sseValue87(value["total"])) &&
    Object.hasOwn(value, "updatedAt") &&
    sseValue87(value["updatedAt"])
  )
}

function sseValue1181(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue1177(value["type"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue1180(value["data"])
  )
}

function sseValue1182(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue617(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue665(value["data"])
  )
}

function sseValue1183(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue667(value["type"]) &&
    Object.hasOwn(value, "durable") &&
    sseValue8(value["durable"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue695(value["data"])
  )
}

function sseValue1184(value: unknown): boolean {
  return value === "execution_source.catalog.changed"
}

function sseValue1185(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "location") &&
    sseValue10(value["location"]) &&
    Object.hasOwn(value, "revision") &&
    sseValue2(value["revision"])
  )
}

function sseValue1186(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue1184(value["type"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue1185(value["data"])
  )
}

function sseValue1187(value: unknown): boolean {
  return value === "execution_source.settings.changed"
}

function sseValue1188(value: unknown): boolean {
  return value === "preferences"
}

function sseValue1189(value: unknown): boolean {
  return value === "catalog"
}

function sseValue1190(value: unknown): boolean {
  return sseValue1188(value) || sseValue1189(value)
}

function sseValue1191(value: unknown): boolean {
  return isSseRecord(value) && Object.hasOwn(value, "scope") && sseValue1190(value["scope"])
}

function sseValue1192(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue1187(value["type"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue1191(value["data"])
  )
}

function sseValue1193(value: unknown): boolean {
  return value === "websearch.updated"
}

function sseValue1194(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue1193(value["type"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue703(value["data"])
  )
}

function sseValue1195(value: unknown): boolean {
  return value === "session.status"
}

function sseValue1196(value: unknown): boolean {
  return value === "idle"
}

function sseValue1197(value: unknown): boolean {
  return isSseRecord(value) && Object.hasOwn(value, "type") && sseValue1196(value["type"])
}

function sseValue1198(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "reason") &&
    sseValue2(value["reason"]) &&
    Object.hasOwn(value, "provider") &&
    sseValue2(value["provider"]) &&
    Object.hasOwn(value, "title") &&
    sseValue2(value["title"]) &&
    Object.hasOwn(value, "message") &&
    sseValue2(value["message"]) &&
    Object.hasOwn(value, "label") &&
    sseValue2(value["label"]) &&
    (!Object.hasOwn(value, "link") || sseValue2(value["link"]))
  )
}

function sseValue1199(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "type") &&
    sseValue436(value["type"]) &&
    Object.hasOwn(value, "attempt") &&
    sseValue6(value["attempt"]) &&
    Object.hasOwn(value, "message") &&
    sseValue2(value["message"]) &&
    (!Object.hasOwn(value, "action") || sseValue1198(value["action"])) &&
    Object.hasOwn(value, "next") &&
    sseValue6(value["next"])
  )
}

function sseValue1200(value: unknown): boolean {
  return value === "busy"
}

function sseValue1201(value: unknown): boolean {
  return isSseRecord(value) && Object.hasOwn(value, "type") && sseValue1200(value["type"])
}

function sseValue1202(value: unknown): boolean {
  return sseValue1197(value) || sseValue1199(value) || sseValue1201(value)
}

function sseValue1203(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "sessionID") &&
    sseValue11(value["sessionID"]) &&
    Object.hasOwn(value, "status") &&
    sseValue1202(value["status"])
  )
}

function sseValue1204(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue1195(value["type"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue1203(value["data"])
  )
}

function sseValue1205(value: unknown): boolean {
  return value === "session.idle"
}

function sseValue1206(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue1205(value["type"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue285(value["data"])
  )
}

function sseValue1207(value: unknown): boolean {
  return value === "tui.prompt.append"
}

function sseValue1208(value: unknown): boolean {
  return isSseRecord(value) && Object.hasOwn(value, "text") && sseValue2(value["text"])
}

function sseValue1209(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue1207(value["type"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue1208(value["data"])
  )
}

function sseValue1210(value: unknown): boolean {
  return value === "tui.command.execute"
}

function sseValue1211(value: unknown): boolean {
  return value === "session.list"
}

function sseValue1212(value: unknown): boolean {
  return value === "session.new"
}

function sseValue1213(value: unknown): boolean {
  return value === "session.share"
}

function sseValue1214(value: unknown): boolean {
  return value === "session.interrupt"
}

function sseValue1215(value: unknown): boolean {
  return value === "session.background"
}

function sseValue1216(value: unknown): boolean {
  return value === "session.compact"
}

function sseValue1217(value: unknown): boolean {
  return value === "session.page.up"
}

function sseValue1218(value: unknown): boolean {
  return value === "session.page.down"
}

function sseValue1219(value: unknown): boolean {
  return value === "session.line.up"
}

function sseValue1220(value: unknown): boolean {
  return value === "session.line.down"
}

function sseValue1221(value: unknown): boolean {
  return value === "session.half.page.up"
}

function sseValue1222(value: unknown): boolean {
  return value === "session.half.page.down"
}

function sseValue1223(value: unknown): boolean {
  return value === "session.first"
}

function sseValue1224(value: unknown): boolean {
  return value === "session.last"
}

function sseValue1225(value: unknown): boolean {
  return value === "prompt.clear"
}

function sseValue1226(value: unknown): boolean {
  return value === "prompt.submit"
}

function sseValue1227(value: unknown): boolean {
  return value === "agent.cycle"
}

function sseValue1228(value: unknown): boolean {
  return (
    sseValue1211(value) ||
    sseValue1212(value) ||
    sseValue1213(value) ||
    sseValue1214(value) ||
    sseValue1215(value) ||
    sseValue1216(value) ||
    sseValue1217(value) ||
    sseValue1218(value) ||
    sseValue1219(value) ||
    sseValue1220(value) ||
    sseValue1221(value) ||
    sseValue1222(value) ||
    sseValue1223(value) ||
    sseValue1224(value) ||
    sseValue1225(value) ||
    sseValue1226(value) ||
    sseValue1227(value)
  )
}

function sseValue1229(value: unknown): boolean {
  return sseValue1228(value) || sseValue2(value)
}

function sseValue1230(value: unknown): boolean {
  return isSseRecord(value) && Object.hasOwn(value, "command") && sseValue1229(value["command"])
}

function sseValue1231(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue1210(value["type"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue1230(value["data"])
  )
}

function sseValue1232(value: unknown): boolean {
  return value === "tui.toast.show"
}

function sseValue1233(value: unknown): boolean {
  return value === "info"
}

function sseValue1234(value: unknown): boolean {
  return value === "success"
}

function sseValue1235(value: unknown): boolean {
  return value === "warning"
}

function sseValue1236(value: unknown): boolean {
  return sseValue1233(value) || sseValue1234(value) || sseValue1235(value) || sseValue250(value)
}

function sseValue1237(value: unknown): boolean {
  return sseValue330(value) || sseValue29(value)
}

function sseValue1238(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    (!Object.hasOwn(value, "title") || sseValue2(value["title"])) &&
    Object.hasOwn(value, "message") &&
    sseValue2(value["message"]) &&
    Object.hasOwn(value, "variant") &&
    sseValue1236(value["variant"]) &&
    (!Object.hasOwn(value, "duration") || sseValue1237(value["duration"]))
  )
}

function sseValue1239(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue1232(value["type"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue1238(value["data"])
  )
}

function sseValue1240(value: unknown): boolean {
  return value === "tui.session.select"
}

function sseValue1241(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue1240(value["type"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue285(value["data"])
  )
}

function sseValue1242(value: unknown): boolean {
  return value === "installation.updated"
}

function sseValue1243(value: unknown): boolean {
  return isSseRecord(value) && Object.hasOwn(value, "version") && sseValue2(value["version"])
}

function sseValue1244(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue1242(value["type"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue1243(value["data"])
  )
}

function sseValue1245(value: unknown): boolean {
  return value === "installation.update-available"
}

function sseValue1246(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue1245(value["type"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue1243(value["data"])
  )
}

function sseValue1247(value: unknown): boolean {
  return value === "vcs.branch.updated"
}

function sseValue1248(value: unknown): boolean {
  return isSseRecord(value) && (!Object.hasOwn(value, "branch") || sseValue2(value["branch"]))
}

function sseValue1249(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue1247(value["type"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue1248(value["data"])
  )
}

function sseValue1250(value: unknown): boolean {
  return value === "mcp.status.changed"
}

function sseValue1251(value: unknown): boolean {
  return isSseRecord(value) && Object.hasOwn(value, "server") && sseValue2(value["server"])
}

function sseValue1252(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue1250(value["type"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue1251(value["data"])
  )
}

function sseValue1253(value: unknown): boolean {
  return value === "mcp.resources.changed"
}

function sseValue1254(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue4(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue1253(value["type"]) &&
    (!Object.hasOwn(value, "location") || sseValue702(value["location"])) &&
    Object.hasOwn(value, "data") &&
    sseValue1251(value["data"])
  )
}

function sseValue1255(value: unknown): boolean {
  return sseValue4(value) || sseValue29(value)
}

function sseValue1256(value: unknown): boolean {
  return typeof value === "string" && new RegExp("^(?:rpc\\.[\\s\\S]*)(?![\\s\\S])").test(value)
}

function sseValue1257(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    Object.hasOwn(value, "created") &&
    sseValue1(value["created"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue1255(value["metadata"])) &&
    Object.hasOwn(value, "type") &&
    sseValue1256(value["type"]) &&
    Object.hasOwn(value, "location") &&
    sseValue702(value["location"]) &&
    Object.hasOwn(value, "data") &&
    sseValue4(value["data"])
  )
}

function sseValue1258(value: unknown): boolean {
  return sseValue702(value) || sseValue29(value)
}

function sseValue1259(value: unknown): boolean {
  return value === "server.connected"
}

function sseValue1260(value: unknown): boolean {
  return (
    isSseRecord(value) &&
    Object.hasOwn(value, "id") &&
    sseValue0(value["id"]) &&
    (!Object.hasOwn(value, "metadata") || sseValue1255(value["metadata"])) &&
    (!Object.hasOwn(value, "location") || sseValue1258(value["location"])) &&
    Object.hasOwn(value, "type") &&
    sseValue1259(value["type"]) &&
    Object.hasOwn(value, "data") &&
    sseValue703(value["data"])
  )
}

function sseValue1261(value: unknown): boolean {
  return (
    sseValue704(value) ||
    sseValue706(value) ||
    sseValue708(value) ||
    sseValue712(value) ||
    sseValue714(value) ||
    sseValue716(value) ||
    sseValue719(value) ||
    sseValue721(value) ||
    sseValue723(value) ||
    sseValue724(value) ||
    sseValue725(value) ||
    sseValue726(value) ||
    sseValue727(value) ||
    sseValue728(value) ||
    sseValue729(value) ||
    sseValue730(value) ||
    sseValue731(value) ||
    sseValue732(value) ||
    sseValue733(value) ||
    sseValue734(value) ||
    sseValue735(value) ||
    sseValue736(value) ||
    sseValue737(value) ||
    sseValue738(value) ||
    sseValue739(value) ||
    sseValue742(value) ||
    sseValue743(value) ||
    sseValue744(value) ||
    sseValue745(value) ||
    sseValue746(value) ||
    sseValue747(value) ||
    sseValue748(value) ||
    sseValue749(value) ||
    sseValue750(value) ||
    sseValue751(value) ||
    sseValue752(value) ||
    sseValue753(value) ||
    sseValue754(value) ||
    sseValue755(value) ||
    sseValue756(value) ||
    sseValue757(value) ||
    sseValue758(value) ||
    sseValue759(value) ||
    sseValue760(value) ||
    sseValue761(value) ||
    sseValue762(value) ||
    sseValue763(value) ||
    sseValue764(value) ||
    sseValue765(value) ||
    sseValue766(value) ||
    sseValue769(value) ||
    sseValue770(value) ||
    sseValue771(value) ||
    sseValue773(value) ||
    sseValue774(value) ||
    sseValue775(value) ||
    sseValue778(value) ||
    sseValue779(value) ||
    sseValue780(value) ||
    sseValue783(value) ||
    sseValue784(value) ||
    sseValue785(value) ||
    sseValue786(value) ||
    sseValue787(value) ||
    sseValue790(value) ||
    sseValue791(value) ||
    sseValue792(value) ||
    sseValue793(value) ||
    sseValue794(value) ||
    sseValue795(value) ||
    sseValue796(value) ||
    sseValue797(value) ||
    sseValue798(value) ||
    sseValue843(value) ||
    sseValue853(value) ||
    sseValue857(value) ||
    sseValue860(value) ||
    sseValue884(value) ||
    sseValue896(value) ||
    sseValue898(value) ||
    sseValue907(value) ||
    sseValue909(value) ||
    sseValue913(value) ||
    sseValue920(value) ||
    sseValue922(value) ||
    sseValue930(value) ||
    sseValue937(value) ||
    sseValue939(value) ||
    sseValue946(value) ||
    sseValue949(value) ||
    sseValue952(value) ||
    sseValue954(value) ||
    sseValue956(value) ||
    sseValue958(value) ||
    sseValue964(value) ||
    sseValue966(value) ||
    sseValue969(value) ||
    sseValue972(value) ||
    sseValue978(value) ||
    sseValue981(value) ||
    sseValue984(value) ||
    sseValue987(value) ||
    sseValue990(value) ||
    sseValue1021(value) ||
    sseValue1026(value) ||
    sseValue1029(value) ||
    sseValue1048(value) ||
    sseValue1059(value) ||
    sseValue1073(value) ||
    sseValue1076(value) ||
    sseValue1080(value) ||
    sseValue1082(value) ||
    sseValue1092(value) ||
    sseValue1094(value) ||
    sseValue1100(value) ||
    sseValue1103(value) ||
    sseValue1107(value) ||
    sseValue1111(value) ||
    sseValue1114(value) ||
    sseValue1116(value) ||
    sseValue1125(value) ||
    sseValue1136(value) ||
    sseValue1138(value) ||
    sseValue1140(value) ||
    sseValue1143(value) ||
    sseValue1146(value) ||
    sseValue1149(value) ||
    sseValue1151(value) ||
    sseValue1154(value) ||
    sseValue1156(value) ||
    sseValue1159(value) ||
    sseValue1171(value) ||
    sseValue1176(value) ||
    sseValue1181(value) ||
    sseValue1182(value) ||
    sseValue1183(value) ||
    sseValue1186(value) ||
    sseValue1192(value) ||
    sseValue1194(value) ||
    sseValue1204(value) ||
    sseValue1206(value) ||
    sseValue1209(value) ||
    sseValue1231(value) ||
    sseValue1239(value) ||
    sseValue1241(value) ||
    sseValue1244(value) ||
    sseValue1246(value) ||
    sseValue1249(value) ||
    sseValue1252(value) ||
    sseValue1254(value) ||
    sseValue1257(value) ||
    sseValue1260(value)
  )
}

function isSessionLogSse(value: unknown): value is SessionLogOutput {
  return sseValue700(value)
}

function decodeSessionLogSse(value: unknown): SessionLogOutput {
  if (!isSessionLogSse(value)) throw new Error("Invalid encoded SSE data: SessionLog")
  return value
}

function isEventSubscribeSse(value: unknown): value is EventSubscribeOutput {
  return sseValue1261(value)
}

function decodeEventSubscribeSse(value: unknown): EventSubscribeOutput {
  if (!isEventSubscribeSse(value)) throw new Error("Invalid encoded SSE data: EventSubscribe")
  return value
}

export function make(options: ClientOptions) {
  const fetch = options.fetch ?? globalThis.fetch

  const prepare = (descriptor: RequestDescriptor, requestOptions?: RequestOptions) => {
    // A leading slash would replace any path prefix on baseUrl, so join relative to it.
    const baseUrl = new URL(options.baseUrl)
    if (!baseUrl.pathname.endsWith("/")) baseUrl.pathname += "/"
    const url = new URL(descriptor.path.slice(1), baseUrl)
    for (const [key, value] of Object.entries(descriptor.query ?? {})) appendQuery(url.searchParams, key, value)
    const headers = new Headers(options.headers)
    for (const [key, value] of Object.entries(descriptor.headers ?? {})) {
      if (value !== undefined && value !== null) headers.set(key, String(value))
    }
    for (const [key, value] of new Headers(requestOptions?.headers)) headers.set(key, value)
    if (descriptor.body !== undefined && !headers.has("content-type"))
      headers.set("content-type", descriptor.binaryBody ? "application/octet-stream" : "application/json")
    return {
      url,
      init: {
        method: descriptor.method,
        signal: requestOptions?.signal,
        headers,
        body:
          descriptor.body === undefined
            ? undefined
            : descriptor.binaryBody
              ? (descriptor.body as RequestInit["body"])
              : JSON.stringify(descriptor.body),
      } satisfies RequestInit,
    }
  }

  const execute = async (descriptor: RequestDescriptor, requestOptions?: RequestOptions) => {
    try {
      const prepared = prepare(descriptor, requestOptions)
      return await fetch(prepared.url, prepared.init)
    } catch (cause) {
      throw new ClientError("Transport", { cause })
    }
  }

  const responseError = async (response: Response, descriptor: RequestDescriptor): Promise<never> => {
    if (descriptor.declaredStatuses.includes(response.status))
      throw declared((await json(response)) as DeclaredErrorBody)
    try {
      await response.body?.cancel()
    } catch {}
    throw new ClientError("UnexpectedStatus", { cause: { status: response.status }, detail: String(response.status) })
  }

  const request = async <A>(descriptor: RequestDescriptor, requestOptions?: RequestOptions): Promise<A> => {
    const response = await execute(descriptor, requestOptions)
    if (response.status !== descriptor.successStatus) return responseError(response, descriptor)
    if (descriptor.binary) return new Uint8Array(await response.arrayBuffer()) as A
    if (descriptor.empty) {
      try {
        await response.body?.cancel()
      } catch {}
      return undefined as A
    }
    return (await json(response)) as A
  }

  const sse = <A>(
    descriptor: RequestDescriptor,
    decode: (value: unknown) => A,
    requestOptions?: RequestOptions,
  ): AsyncIterable<A> => ({
    async *[Symbol.asyncIterator]() {
      const response = await execute(descriptor, requestOptions)
      if (response.status !== descriptor.successStatus) await responseError(response, descriptor)
      if (!isContentType(response, "text/event-stream")) {
        try {
          await response.body?.cancel()
        } catch {}
        throw new ClientError("UnsupportedContentType", { detail: response.headers.get("content-type") })
      }
      if (response.body === null) throw new ClientError("MalformedResponse")
      const reader = response.body.getReader()
      const decoder = new TextDecoder()
      let buffer = ""
      try {
        while (true) {
          let next
          try {
            next = await reader.read()
          } catch (cause) {
            throw new ClientError("Transport", { cause })
          }
          if (!next.done) requestOptions?.onActivity?.()
          buffer += decoder.decode(next.value, { stream: !next.done })
          if (buffer.length > maxSseEventBytes) throw new ClientError("SseEventTooLarge")
          const trailingCarriageReturn = !next.done && buffer.endsWith("\r")
          if (trailingCarriageReturn) buffer = buffer.slice(0, -1)
          buffer = buffer.replaceAll("\r\n", "\n").replaceAll("\r", "\n")
          if (trailingCarriageReturn) buffer += "\r"
          if (next.done && buffer !== "") buffer += "\n\n"
          let boundary = buffer.indexOf("\n\n")
          while (boundary >= 0) {
            const block = buffer.slice(0, boundary)
            buffer = buffer.slice(boundary + 2)
            const data = block
              .split("\n")
              .flatMap((line) => (line.startsWith("data:") ? [line.slice(5).trimStart()] : []))
              .join("\n")
            if (data !== "") {
              try {
                const value: unknown = JSON.parse(data)
                yield decode(value)
              } catch (cause) {
                throw new ClientError("MalformedResponse", { cause })
              }
            }
            boundary = buffer.indexOf("\n\n")
          }
          if (next.done) return
        }
      } finally {
        try {
          await reader.cancel()
        } catch {}
        reader.releaseLock()
      }
    },
  })

  return {
    server: {
      info: (requestOptions?: RequestOptions) =>
        request<ServerInfoOutput>(
          { method: "GET", path: `/api/info`, successStatus: 200, declaredStatuses: [400, 401], empty: false },
          requestOptions,
        ),
      localPackage: (input: ServerLocalPackageInput, requestOptions?: RequestOptions) =>
        request<ServerLocalPackageOutput>(
          {
            method: "POST",
            path: `/api/local-package`,
            body: {
              directory: input["directory"],
              instance: input["instance"],
              command: input["command"],
              source: input["source"],
            },
            successStatus: 200,
            declaredStatuses: [400, 401],
            empty: false,
          },
          requestOptions,
        ),
      localPackageBinding: (input: ServerLocalPackageBindingInput, requestOptions?: RequestOptions) =>
        request<ServerLocalPackageBindingOutput>(
          {
            method: "POST",
            path: `/api/local-package-binding`,
            body: { directory: input["directory"], instance: input["instance"] },
            successStatus: 200,
            declaredStatuses: [400, 401],
            empty: false,
          },
          requestOptions,
        ),
      pair: (requestOptions?: RequestOptions) =>
        request<ServerPairOutput>(
          { method: "POST", path: `/api/pair`, successStatus: 200, declaredStatuses: [400, 401], empty: false },
          requestOptions,
        ),
      connect: (input: ServerConnectInput, requestOptions?: RequestOptions) =>
        request<ServerConnectOutput>(
          {
            method: "GET",
            path: `/auth/connect/${encodeURIComponent(input.code)}`,
            successStatus: 200,
            declaredStatuses: [400, 401],
            empty: false,
          },
          requestOptions,
        ),
    },
    location: {
      get: (input?: LocationGetInput, requestOptions?: RequestOptions) =>
        request<LocationGetOutput>(
          {
            method: "GET",
            path: `/api/location`,
            query: { location: input?.["location"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404],
            empty: false,
          },
          requestOptions,
        ),
      reload: (requestOptions?: RequestOptions) =>
        request<LocationReloadOutput>(
          {
            method: "POST",
            path: `/api/location/reload`,
            successStatus: 204,
            declaredStatuses: [400, 401, 503],
            empty: true,
          },
          requestOptions,
        ),
    },
    agent: {
      list: (input?: AgentListInput, requestOptions?: RequestOptions) =>
        request<AgentListOutput>(
          {
            method: "GET",
            path: `/api/agent`,
            query: { location: input?.["location"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404],
            empty: false,
          },
          requestOptions,
        ),
      get: (input: AgentGetInput, requestOptions?: RequestOptions) =>
        request<AgentGetOutput>(
          {
            method: "GET",
            path: `/api/agent/${encodeURIComponent(input.agentID)}`,
            query: { location: input["location"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404],
            empty: false,
          },
          requestOptions,
        ),
    },
    "server.executionSource": {
      list: (input?: ServerExecutionSourceListInput, requestOptions?: RequestOptions) =>
        request<ServerExecutionSourceListOutput>(
          {
            method: "GET",
            path: `/api/execution-source`,
            query: { location: input?.["location"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404],
            empty: false,
          },
          requestOptions,
        ),
      discover: (input: ServerExecutionSourceDiscoverInput, requestOptions?: RequestOptions) =>
        request<ServerExecutionSourceDiscoverOutput>(
          {
            method: "POST",
            path: `/api/execution-source/${encodeURIComponent(input.sourceID)}/discover`,
            query: { location: input["location"] },
            body: { instanceID: input["instanceID"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404],
            empty: false,
          },
          requestOptions,
        ),
      getPreferences: (requestOptions?: RequestOptions) =>
        request<{ readonly data: ServerExecutionSourceGetPreferencesOutput }>(
          {
            method: "GET",
            path: `/api/execution-source/preferences`,
            successStatus: 200,
            declaredStatuses: [400, 401],
            empty: false,
          },
          requestOptions,
        ).then((value) => value.data),
      setPreferences: (input: ServerExecutionSourceSetPreferencesInput, requestOptions?: RequestOptions) =>
        request<{ readonly data: ServerExecutionSourceSetPreferencesOutput }>(
          {
            method: "POST",
            path: `/api/execution-source/preferences`,
            body: { showInComposer: input["showInComposer"] },
            successStatus: 200,
            declaredStatuses: [400, 401],
            empty: false,
          },
          requestOptions,
        ).then((value) => value.data),
      setEnabled: (input: ServerExecutionSourceSetEnabledInput, requestOptions?: RequestOptions) =>
        request<ServerExecutionSourceSetEnabledOutput>(
          {
            method: "POST",
            path: `/api/execution-source/${encodeURIComponent(input.sourceID)}/enabled`,
            query: { location: input["location"] },
            body: { enabled: input["enabled"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404],
            empty: false,
          },
          requestOptions,
        ),
      upsertInstance: (input: ServerExecutionSourceUpsertInstanceInput, requestOptions?: RequestOptions) =>
        request<ServerExecutionSourceUpsertInstanceOutput>(
          {
            method: "POST",
            path: `/api/execution-source/${encodeURIComponent(input.sourceID)}/instance`,
            query: { location: input["location"] },
            body: {
              id: input["id"],
              label: input["label"],
              connection: input["connection"],
              accountLabel: input["accountLabel"],
              endpointLabel: input["endpointLabel"],
              available: input["available"],
              unavailableReason: input["unavailableReason"],
            },
            successStatus: 200,
            declaredStatuses: [400, 401, 404],
            empty: false,
          },
          requestOptions,
        ),
      removeInstance: (input: ServerExecutionSourceRemoveInstanceInput, requestOptions?: RequestOptions) =>
        request<ServerExecutionSourceRemoveInstanceOutput>(
          {
            method: "DELETE",
            path: `/api/execution-source/${encodeURIComponent(input.sourceID)}/instance/${encodeURIComponent(input.instanceID)}`,
            query: { location: input["location"] },
            successStatus: 204,
            declaredStatuses: [400, 401, 404],
            empty: true,
          },
          requestOptions,
        ),
    },
    "server.pathIdentity": {
      compare: (input: ServerPathIdentityCompareInput, requestOptions?: RequestOptions) =>
        request<ServerPathIdentityCompareOutput>(
          {
            method: "POST",
            path: `/path-identity/compare`,
            query: { location: input["location"] },
            body: input["payload"],
            successStatus: 200,
            declaredStatuses: [400, 401, 404],
            empty: false,
          },
          requestOptions,
        ),
    },
    "server.grant": {
      list: (input?: ServerGrantListInput, requestOptions?: RequestOptions) =>
        request<ServerGrantListOutput>(
          {
            method: "GET",
            path: `/permission/grant`,
            query: { location: input?.["location"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404],
            empty: false,
          },
          requestOptions,
        ),
      revoke: (input: ServerGrantRevokeInput, requestOptions?: RequestOptions) =>
        request<ServerGrantRevokeOutput>(
          {
            method: "DELETE",
            path: `/permission/grant/${encodeURIComponent(input.grantID)}`,
            query: { location: input["location"] },
            body: { expectedRevision: input["expectedRevision"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
      session: {
        permission: {
          grant: (input: ServerGrantSessionPermissionGrantInput, requestOptions?: RequestOptions) =>
            request<ServerGrantSessionPermissionGrantOutput>(
              {
                method: "POST",
                path: `/session/${encodeURIComponent(input.sessionID)}/permission/${encodeURIComponent(input.requestID)}/grant`,
                body: { level: input["level"] },
                successStatus: 200,
                declaredStatuses: [400, 401, 404, 409],
                empty: false,
              },
              requestOptions,
            ),
        },
      },
    },
    plugin: {
      list: (input?: PluginListInput, requestOptions?: RequestOptions) =>
        request<PluginListOutput>(
          {
            method: "GET",
            path: `/api/plugin`,
            query: { location: input?.["location"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404],
            empty: false,
          },
          requestOptions,
        ),
      check: (input?: PluginCheckInput, requestOptions?: RequestOptions) =>
        request<PluginCheckOutput>(
          {
            method: "POST",
            path: `/api/plugin/check`,
            query: { location: input?.["location"] },
            body: { target: input?.["target"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404],
            empty: false,
          },
          requestOptions,
        ),
      update: (input: PluginUpdateInput, requestOptions?: RequestOptions) =>
        request<PluginUpdateOutput>(
          {
            method: "POST",
            path: `/api/plugin/update`,
            query: { location: input["location"] },
            body: { targets: input["targets"] },
            successStatus: 204,
            declaredStatuses: [400, 401, 404, 503],
            empty: true,
          },
          requestOptions,
        ),
    },
    session: {
      list: (input?: SessionListInput, requestOptions?: RequestOptions) =>
        request<SessionListOutput>(
          {
            method: "GET",
            path: `/api/session`,
            query: {
              limit: input?.["limit"],
              order: input?.["order"],
              search: input?.["search"],
              mode: input?.["mode"],
              parentID: input?.["parentID"],
              directory: input?.["directory"],
              project: input?.["project"],
              subpath: input?.["subpath"],
              cursor: input?.["cursor"],
            },
            successStatus: 200,
            declaredStatuses: [400, 401],
            empty: false,
          },
          requestOptions,
        ),
      stats: (input?: SessionStatsInput, requestOptions?: RequestOptions) =>
        request<{ readonly data: SessionStatsOutput }>(
          {
            method: "GET",
            path: `/api/experimental/session/stats`,
            query: {
              from: input?.["from"],
              to: input?.["to"],
              project: input?.["project"],
              timezone: input?.["timezone"],
              tools: input?.["tools"],
            },
            successStatus: 200,
            declaredStatuses: [400, 401],
            empty: false,
          },
          requestOptions,
        ).then((value) => value.data),
      create: (input?: SessionCreateInput, requestOptions?: RequestOptions) =>
        request<{ readonly data: SessionCreateOutput }>(
          {
            method: "POST",
            path: `/api/session`,
            body: {
              id: input?.["id"],
              parentID: input?.["parentID"],
              title: input?.["title"],
              mode: input?.["mode"],
              agent: input?.["agent"],
              model: input?.["model"],
              modelBindings: input?.["modelBindings"],
              location: input?.["location"],
              metadata: input?.["metadata"],
              permissions: input?.["permissions"],
              agentAdoption: input?.["agentAdoption"],
              control: input?.["control"],
              executorPreference: input?.["executorPreference"],
              presetCategoryId: input?.["presetCategoryId"],
              workContract: input?.["workContract"],
              workAdoption: input?.["workAdoption"],
              assistantAdoption: input?.["assistantAdoption"],
              linkedAssets: input?.["linkedAssets"],
            },
            successStatus: 200,
            declaredStatuses: [400, 401, 404, 409, 422],
            empty: false,
          },
          requestOptions,
        ).then((value) => value.data),
      planAgent: (input: SessionPlanAgentInput, requestOptions?: RequestOptions) =>
        request<{ readonly data: SessionPlanAgentOutput }>(
          {
            method: "POST",
            path: `/api/session/plan-agent`,
            body: { location: input["location"], root: input["root"], model: input["model"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404, 422],
            empty: false,
          },
          requestOptions,
        ).then((value) => value.data),
      getConsultation: (input: SessionGetConsultationInput, requestOptions?: RequestOptions) =>
        request<{ readonly data: SessionGetConsultationOutput }>(
          {
            method: "GET",
            path: `/api/session/${encodeURIComponent(input.sessionID)}/consultation`,
            successStatus: 200,
            declaredStatuses: [400, 401, 404, 409],
            empty: false,
          },
          requestOptions,
        ).then((value) => value.data),
      createConsultation: (input: SessionCreateConsultationInput, requestOptions?: RequestOptions) =>
        request<{ readonly data: SessionCreateConsultationOutput }>(
          {
            method: "POST",
            path: `/api/session/${encodeURIComponent(input.sourceSessionID)}/consultation`,
            body: {
              id: input["id"],
              boundary: input["boundary"],
              agent: input["agent"],
              model: input["model"],
              title: input["title"],
              prompt: input["prompt"],
              resume: input["resume"],
            },
            successStatus: 200,
            declaredStatuses: [400, 401, 404, 409, 500],
            empty: false,
          },
          requestOptions,
        ).then((value) => value.data),
      import: (input: SessionImportInput, requestOptions?: RequestOptions) =>
        request<{ readonly data: SessionImportOutput }>(
          {
            method: "POST",
            path: `/api/experimental/session/import`,
            body: { info: input["info"], messages: input["messages"], location: input["location"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404, 409],
            empty: false,
          },
          requestOptions,
        ).then((value) => value.data),
      export: (input: SessionExportInput, requestOptions?: RequestOptions) =>
        request<{ readonly data: SessionExportOutput }>(
          {
            method: "GET",
            path: `/api/experimental/session/${encodeURIComponent(input.sessionID)}/export`,
            query: { sanitize: input["sanitize"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404, 500],
            empty: false,
          },
          requestOptions,
        ).then((value) => value.data),
      active: (requestOptions?: RequestOptions) =>
        request<{ readonly data: SessionActiveOutput }>(
          {
            method: "GET",
            path: `/api/session/active`,
            successStatus: 200,
            declaredStatuses: [400, 401],
            empty: false,
          },
          requestOptions,
        ).then((value) => value.data),
      get: (input: SessionGetInput, requestOptions?: RequestOptions) =>
        request<{ readonly data: SessionGetOutput }>(
          {
            method: "GET",
            path: `/api/session/${encodeURIComponent(input.sessionID)}`,
            successStatus: 200,
            declaredStatuses: [400, 401, 404],
            empty: false,
          },
          requestOptions,
        ).then((value) => value.data),
      remove: (input: SessionRemoveInput, requestOptions?: RequestOptions) =>
        request<SessionRemoveOutput>(
          {
            method: "DELETE",
            path: `/api/session/${encodeURIComponent(input.sessionID)}`,
            successStatus: 204,
            declaredStatuses: [400, 401, 404],
            empty: true,
          },
          requestOptions,
        ),
      fork: (input: SessionForkInput, requestOptions?: RequestOptions) =>
        request<{ readonly data: SessionForkOutput }>(
          {
            method: "POST",
            path: `/api/session/${encodeURIComponent(input.sessionID)}/fork`,
            body: {
              before: input["before"],
              through: input["through"],
              control: input["control"],
              model: input["model"],
              executorPreference: input["executorPreference"],
              expectedSource: input["expectedSource"],
            },
            successStatus: 200,
            declaredStatuses: [400, 401, 404],
            empty: false,
          },
          requestOptions,
        ).then((value) => value.data),
      selectExecutor: (input: SessionSelectExecutorInput, requestOptions?: RequestOptions) =>
        request<{ readonly data: SessionSelectExecutorOutput }>(
          {
            method: "POST",
            path: `/api/session/${encodeURIComponent(input.sessionID)}/executor`,
            body: input["payload"],
            successStatus: 200,
            declaredStatuses: [400, 401, 404],
            empty: false,
          },
          requestOptions,
        ).then((value) => value.data),
      switchAgent: (input: SessionSwitchAgentInput, requestOptions?: RequestOptions) =>
        request<SessionSwitchAgentOutput>(
          {
            method: "POST",
            path: `/api/session/${encodeURIComponent(input.sessionID)}/agent`,
            body: { agent: input["agent"], model: input["model"] },
            successStatus: 204,
            declaredStatuses: [400, 401, 404],
            empty: true,
          },
          requestOptions,
        ),
      switchModel: (input: SessionSwitchModelInput, requestOptions?: RequestOptions) =>
        request<SessionSwitchModelOutput>(
          {
            method: "POST",
            path: `/api/session/${encodeURIComponent(input.sessionID)}/model`,
            body: {
              model: input["model"],
              apply: input["apply"],
              selectionRevision: input["selectionRevision"],
              anchorInputID: input["anchorInputID"],
              sourceRevision: input["sourceRevision"],
            },
            successStatus: 204,
            declaredStatuses: [400, 401, 404],
            empty: true,
          },
          requestOptions,
        ),
      bindConnection: (input: SessionBindConnectionInput, requestOptions?: RequestOptions) =>
        request<SessionBindConnectionOutput>(
          {
            method: "POST",
            path: `/api/session/${encodeURIComponent(input.sessionID)}/model/binding`,
            body: {
              providerID: input["providerID"],
              connection: input["connection"],
              selectionRevision: input["selectionRevision"],
            },
            successStatus: 204,
            declaredStatuses: [400, 401, 404],
            empty: true,
          },
          requestOptions,
        ),
      previewExecutionSource: (input: SessionPreviewExecutionSourceInput, requestOptions?: RequestOptions) =>
        request<{ readonly data: SessionPreviewExecutionSourceOutput }>(
          {
            method: "POST",
            path: `/api/session/${encodeURIComponent(input.sessionID)}/execution-source/preview`,
            body: { executionSource: input["executionSource"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404],
            empty: false,
          },
          requestOptions,
        ).then((value) => value.data),
      switchExecutionSource: (input: SessionSwitchExecutionSourceInput, requestOptions?: RequestOptions) =>
        request<{ readonly data: SessionSwitchExecutionSourceOutput }>(
          {
            method: "POST",
            path: `/api/session/${encodeURIComponent(input.sessionID)}/execution-source`,
            body: { executionSource: input["executionSource"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404],
            empty: false,
          },
          requestOptions,
        ).then((value) => value.data),
      bindings: (input: SessionBindingsInput, requestOptions?: RequestOptions) =>
        request<{ readonly data: SessionBindingsOutput }>(
          {
            method: "GET",
            path: `/api/session/${encodeURIComponent(input.sessionID)}/bindings`,
            successStatus: 200,
            declaredStatuses: [400, 401, 404],
            empty: false,
          },
          requestOptions,
        ).then((value) => value.data),
      update: (input: SessionUpdateInput, requestOptions?: RequestOptions) =>
        request<SessionUpdateOutput>(
          {
            method: "PATCH",
            path: `/api/session/${encodeURIComponent(input.sessionID)}`,
            body: { title: input["title"], metadata: input["metadata"], permissions: input["permissions"] },
            successStatus: 204,
            declaredStatuses: [400, 401, 404],
            empty: true,
          },
          requestOptions,
        ),
      move: (input: SessionMoveInput, requestOptions?: RequestOptions) =>
        request<SessionMoveOutput>(
          {
            method: "POST",
            path: `/api/session/${encodeURIComponent(input.sessionID)}/move`,
            body: { directory: input["directory"], delivery: input["delivery"] },
            successStatus: 204,
            declaredStatuses: [400, 401, 404],
            empty: true,
          },
          requestOptions,
        ),
      prompt: (input: SessionPromptInput, requestOptions?: RequestOptions) =>
        request<{ readonly data: SessionPromptOutput }>(
          {
            method: "POST",
            path: `/api/session/${encodeURIComponent(input.sessionID)}/prompt`,
            body: {
              id: input["id"],
              text: input["text"],
              context: input["context"],
              files: input["files"],
              agents: input["agents"],
              skills: input["skills"],
              workWorkflow: input["workWorkflow"],
              executionSource: input["executionSource"],
              selection: input["selection"],
              metadata: input["metadata"],
              delivery: input["delivery"],
              resume: input["resume"],
            },
            successStatus: 200,
            declaredStatuses: [400, 401, 404, 409],
            empty: false,
          },
          requestOptions,
        ).then((value) => value.data),
      command: (input: SessionCommandInput, requestOptions?: RequestOptions) =>
        request<SessionCommandOutput>(
          {
            method: "POST",
            path: `/api/session/${encodeURIComponent(input.sessionID)}/command`,
            body: {
              name: input["name"],
              text: input["text"],
              context: input["context"],
              files: input["files"],
              agents: input["agents"],
              skills: input["skills"],
              workWorkflow: input["workWorkflow"],
              executionSource: input["executionSource"],
              selection: input["selection"],
              delivery: input["delivery"],
            },
            successStatus: 204,
            declaredStatuses: [400, 401, 404, 500],
            empty: true,
          },
          requestOptions,
        ),
      skill: (input: SessionSkillInput, requestOptions?: RequestOptions) =>
        request<SessionSkillOutput>(
          {
            method: "POST",
            path: `/api/experimental/session/${encodeURIComponent(input.sessionID)}/skill`,
            body: { id: input["id"], resume: input["resume"] },
            successStatus: 204,
            declaredStatuses: [400, 401, 404],
            empty: true,
          },
          requestOptions,
        ),
      synthetic: (input: SessionSyntheticInput, requestOptions?: RequestOptions) =>
        request<{ readonly data: SessionSyntheticOutput }>(
          {
            method: "POST",
            path: `/api/session/${encodeURIComponent(input.sessionID)}/synthetic`,
            body: {
              id: input["id"],
              text: input["text"],
              description: input["description"],
              metadata: input["metadata"],
              delivery: input["delivery"],
              resume: input["resume"],
            },
            successStatus: 200,
            declaredStatuses: [400, 401, 404, 409],
            empty: false,
          },
          requestOptions,
        ).then((value) => value.data),
      shell: (input: SessionShellInput, requestOptions?: RequestOptions) =>
        request<SessionShellOutput>(
          {
            method: "POST",
            path: `/api/session/${encodeURIComponent(input.sessionID)}/shell`,
            body: { id: input["id"], command: input["command"] },
            successStatus: 204,
            declaredStatuses: [400, 401, 404],
            empty: true,
          },
          requestOptions,
        ),
      compact: (input: SessionCompactInput, requestOptions?: RequestOptions) =>
        request<{ readonly data: SessionCompactOutput }>(
          {
            method: "POST",
            path: `/api/session/${encodeURIComponent(input.sessionID)}/compact`,
            body: { id: input["id"], delivery: input["delivery"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404, 409],
            empty: false,
          },
          requestOptions,
        ).then((value) => value.data),
      wait: (input: SessionWaitInput, requestOptions?: RequestOptions) =>
        request<SessionWaitOutput>(
          {
            method: "POST",
            path: `/api/experimental/session/${encodeURIComponent(input.sessionID)}/wait`,
            successStatus: 204,
            declaredStatuses: [400, 401, 404, 503],
            empty: true,
          },
          requestOptions,
        ),
      revert: {
        stage: (input: SessionRevertStageInput, requestOptions?: RequestOptions) =>
          request<{ readonly data: SessionRevertStageOutput }>(
            {
              method: "POST",
              path: `/api/session/${encodeURIComponent(input.sessionID)}/revert/stage`,
              body: { messageID: input["messageID"], files: input["files"] },
              successStatus: 200,
              declaredStatuses: [400, 401, 404, 409, 500],
              empty: false,
            },
            requestOptions,
          ).then((value) => value.data),
        clear: (input: SessionRevertClearInput, requestOptions?: RequestOptions) =>
          request<SessionRevertClearOutput>(
            {
              method: "DELETE",
              path: `/api/session/${encodeURIComponent(input.sessionID)}/revert`,
              successStatus: 204,
              declaredStatuses: [400, 401, 404, 409, 500],
              empty: true,
            },
            requestOptions,
          ),
        commit: (input: SessionRevertCommitInput, requestOptions?: RequestOptions) =>
          request<SessionRevertCommitOutput>(
            {
              method: "POST",
              path: `/api/session/${encodeURIComponent(input.sessionID)}/revert/commit`,
              successStatus: 204,
              declaredStatuses: [400, 401, 404, 409],
              empty: true,
            },
            requestOptions,
          ),
      },
      context: (input: SessionContextInput, requestOptions?: RequestOptions) =>
        request<{ readonly data: SessionContextOutput }>(
          {
            method: "GET",
            path: `/api/session/${encodeURIComponent(input.sessionID)}/context`,
            successStatus: 200,
            declaredStatuses: [400, 401, 404, 500],
            empty: false,
          },
          requestOptions,
        ).then((value) => value.data),
      diff: (input: SessionDiffInput, requestOptions?: RequestOptions) =>
        request<{ readonly data: SessionDiffOutput }>(
          {
            method: "GET",
            path: `/api/session/${encodeURIComponent(input.sessionID)}/diff`,
            query: { from: input["from"], to: input["to"], context: input["context"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404, 500],
            empty: false,
          },
          requestOptions,
        ).then((value) => value.data),
      inbox: {
        list: (input: SessionInboxListInput, requestOptions?: RequestOptions) =>
          request<{ readonly data: SessionInboxListOutput }>(
            {
              method: "GET",
              path: `/api/session/${encodeURIComponent(input.sessionID)}/inbox`,
              successStatus: 200,
              declaredStatuses: [400, 401, 404],
              empty: false,
            },
            requestOptions,
          ).then((value) => value.data),
        cancel: (input: SessionInboxCancelInput, requestOptions?: RequestOptions) =>
          request<SessionInboxCancelOutput>(
            {
              method: "DELETE",
              path: `/api/session/${encodeURIComponent(input.sessionID)}/inbox/${encodeURIComponent(input.inboxID)}`,
              successStatus: 204,
              declaredStatuses: [400, 401, 404, 409],
              empty: true,
            },
            requestOptions,
          ),
        update: (input: SessionInboxUpdateInput, requestOptions?: RequestOptions) =>
          request<SessionInboxUpdateOutput>(
            {
              method: "PATCH",
              path: `/api/session/${encodeURIComponent(input.sessionID)}/inbox/${encodeURIComponent(input.inboxID)}`,
              body: { delivery: input["delivery"] },
              successStatus: 204,
              declaredStatuses: [400, 401, 404, 409],
              empty: true,
            },
            requestOptions,
          ),
      },
      instructions: {
        entry: {
          list: (input: SessionInstructionsEntryListInput, requestOptions?: RequestOptions) =>
            request<{ readonly data: SessionInstructionsEntryListOutput }>(
              {
                method: "GET",
                path: `/api/experimental/session/${encodeURIComponent(input.sessionID)}/instructions/entries`,
                successStatus: 200,
                declaredStatuses: [400, 401, 404],
                empty: false,
              },
              requestOptions,
            ).then((value) => value.data),
          put: (input: SessionInstructionsEntryPutInput, requestOptions?: RequestOptions) =>
            request<SessionInstructionsEntryPutOutput>(
              {
                method: "PUT",
                path: `/api/experimental/session/${encodeURIComponent(input.sessionID)}/instructions/entries/${encodeURIComponent(input.key)}`,
                body: { value: input["value"] },
                successStatus: 204,
                declaredStatuses: [400, 401, 404, 413],
                empty: true,
              },
              requestOptions,
            ),
          remove: (input: SessionInstructionsEntryRemoveInput, requestOptions?: RequestOptions) =>
            request<SessionInstructionsEntryRemoveOutput>(
              {
                method: "DELETE",
                path: `/api/experimental/session/${encodeURIComponent(input.sessionID)}/instructions/entries/${encodeURIComponent(input.key)}`,
                successStatus: 204,
                declaredStatuses: [400, 401, 404],
                empty: true,
              },
              requestOptions,
            ),
        },
      },
      generate: (input: SessionGenerateInput, requestOptions?: RequestOptions) =>
        request<{ readonly data: SessionGenerateOutput }>(
          {
            method: "POST",
            path: `/api/session/${encodeURIComponent(input.sessionID)}/generate`,
            body: { prompt: input["prompt"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404, 503],
            empty: false,
          },
          requestOptions,
        ).then((value) => value.data),
      log: Object.assign(
        (input: SessionLogInput, requestOptions?: RequestOptions): AsyncIterable<SessionLogOutput> =>
          sse(
            {
              method: "GET",
              path: `/api/experimental/session/${encodeURIComponent(input.sessionID)}/log`,
              query: { after: input["after"], follow: input["follow"] },
              successStatus: 200,
              declaredStatuses: [400, 401, 404],
              empty: false,
            },
            decodeSessionLogSse,
            requestOptions,
          ),
        {
          raw: (input: SessionLogInput, requestOptions?: RequestOptions): AsyncIterable<unknown> =>
            sse(
              {
                method: "GET",
                path: `/api/experimental/session/${encodeURIComponent(input.sessionID)}/log`,
                query: { after: input["after"], follow: input["follow"] },
                successStatus: 200,
                declaredStatuses: [400, 401, 404],
                empty: false,
              },
              (value: unknown) => value,
              requestOptions,
            ),
        },
      ),
      interrupt: (input: SessionInterruptInput, requestOptions?: RequestOptions) =>
        request<SessionInterruptOutput>(
          {
            method: "POST",
            path: `/api/session/${encodeURIComponent(input.sessionID)}/interrupt`,
            query: { resume: input["resume"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404],
            empty: false,
          },
          requestOptions,
        ),
      background: (input: SessionBackgroundInput, requestOptions?: RequestOptions) =>
        request<SessionBackgroundOutput>(
          {
            method: "POST",
            path: `/api/session/${encodeURIComponent(input.sessionID)}/background`,
            successStatus: 204,
            declaredStatuses: [400, 401, 404],
            empty: true,
          },
          requestOptions,
        ),
      answerSource: (input: SessionAnswerSourceInput, requestOptions?: RequestOptions) =>
        request<SessionAnswerSourceOutput>(
          {
            method: "GET",
            path: `/api/session/${encodeURIComponent(input.sessionID)}/message/${encodeURIComponent(input.messageID)}/answer-source`,
            query: {
              userMessageID: input["userMessageID"],
              readMessageID: input["readMessageID"],
              callID: input["callID"],
              contentIndex: input["contentIndex"],
              kind: input["kind"],
            },
            successStatus: 200,
            declaredStatuses: [400, 401],
            empty: false,
          },
          requestOptions,
        ),
      message: {
        get: (input: SessionMessageGetInput, requestOptions?: RequestOptions) =>
          request<{ readonly data: SessionMessageGetOutput }>(
            {
              method: "GET",
              path: `/api/session/${encodeURIComponent(input.sessionID)}/message/${encodeURIComponent(input.messageID)}`,
              successStatus: 200,
              declaredStatuses: [400, 401, 404],
              empty: false,
            },
            requestOptions,
          ).then((value) => value.data),
      },
      form: {
        list: (input: SessionFormListInput, requestOptions?: RequestOptions) =>
          request<{ readonly data: SessionFormListOutput }>(
            {
              method: "GET",
              path: `/api/session/${encodeURIComponent(input.sessionID)}/form`,
              successStatus: 200,
              declaredStatuses: [400, 401, 404],
              empty: false,
            },
            requestOptions,
          ).then((value) => value.data),
        create: (input: SessionFormCreateInput, requestOptions?: RequestOptions) =>
          request<{ readonly data: SessionFormCreateOutput }>(
            {
              method: "POST",
              path: `/api/session/${encodeURIComponent(input.sessionID)}/form`,
              body: { id: input["id"], title: input["title"], metadata: input["metadata"], fields: input["fields"] },
              successStatus: 200,
              declaredStatuses: [400, 401, 404, 409],
              empty: false,
            },
            requestOptions,
          ).then((value) => value.data),
        get: (input: SessionFormGetInput, requestOptions?: RequestOptions) =>
          request<{ readonly data: SessionFormGetOutput }>(
            {
              method: "GET",
              path: `/api/session/${encodeURIComponent(input.sessionID)}/form/${encodeURIComponent(input.formID)}`,
              successStatus: 200,
              declaredStatuses: [400, 401, 404],
              empty: false,
            },
            requestOptions,
          ).then((value) => value.data),
        reply: (input: SessionFormReplyInput, requestOptions?: RequestOptions) =>
          request<SessionFormReplyOutput>(
            {
              method: "POST",
              path: `/api/session/${encodeURIComponent(input.sessionID)}/form/${encodeURIComponent(input.formID)}/reply`,
              body: { answer: input["answer"] },
              successStatus: 204,
              declaredStatuses: [400, 401, 404, 409],
              empty: true,
            },
            requestOptions,
          ),
        cancel: (input: SessionFormCancelInput, requestOptions?: RequestOptions) =>
          request<SessionFormCancelOutput>(
            {
              method: "DELETE",
              path: `/api/session/${encodeURIComponent(input.sessionID)}/form/${encodeURIComponent(input.formID)}`,
              query: { message: input["message"] },
              successStatus: 204,
              declaredStatuses: [400, 401, 404, 409],
              empty: true,
            },
            requestOptions,
          ),
      },
      environment: (input: SessionEnvironmentInput, requestOptions?: RequestOptions) =>
        request<SessionEnvironmentOutput>(
          {
            method: "PUT",
            path: `/api/session/${encodeURIComponent(input.sessionID)}/environment`,
            body: { variables: input["variables"] },
            successStatus: 204,
            declaredStatuses: [400, 401, 404],
            empty: true,
          },
          requestOptions,
        ),
      view: (input: SessionViewInput, requestOptions?: RequestOptions) =>
        request<SessionViewOutput>(
          {
            method: "POST",
            path: `/api/session/${encodeURIComponent(input.sessionID)}/view`,
            body: { idle: input["idle"] },
            successStatus: 204,
            declaredStatuses: [400, 401, 404],
            empty: true,
          },
          requestOptions,
        ),
    },
    sessionGoal: {
      list: (input: SessionGoalListInput, requestOptions?: RequestOptions) =>
        request<{ readonly data: SessionGoalListOutput }>(
          {
            method: "GET",
            path: `/api/session/${encodeURIComponent(input.sessionID)}/goal`,
            query: { directory: input["directory"], workspace: input["workspace"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404],
            empty: false,
          },
          requestOptions,
        ).then((value) => value.data),
      get: (input: SessionGoalGetInput, requestOptions?: RequestOptions) =>
        request<{ readonly data: SessionGoalGetOutput }>(
          {
            method: "GET",
            path: `/api/session/${encodeURIComponent(input.sessionID)}/goal/${encodeURIComponent(input.goalID)}`,
            query: { directory: input["directory"], workspace: input["workspace"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404],
            empty: false,
          },
          requestOptions,
        ).then((value) => value.data),
      set: (input: SessionGoalSetInput, requestOptions?: RequestOptions) =>
        request<{ readonly data: SessionGoalSetOutput }>(
          {
            method: "POST",
            path: `/api/session/${encodeURIComponent(input.sessionID)}/goal`,
            query: { directory: input["directory"], workspace: input["workspace"] },
            body: {
              goalID: input["goalID"],
              objective: input["objective"],
              conditions: input["conditions"],
              budget: input["budget"],
            },
            successStatus: 200,
            declaredStatuses: [400, 401, 404, 409],
            empty: false,
          },
          requestOptions,
        ).then((value) => value.data),
      edit: (input: SessionGoalEditInput, requestOptions?: RequestOptions) =>
        request<{ readonly data: SessionGoalEditOutput }>(
          {
            method: "PATCH",
            path: `/api/session/${encodeURIComponent(input.sessionID)}/goal/${encodeURIComponent(input.goalID)}`,
            query: { directory: input["directory"], workspace: input["workspace"] },
            body: {
              expectedRevision: input["expectedRevision"],
              objective: input["objective"],
              conditions: input["conditions"],
              budget: input["budget"],
            },
            successStatus: 200,
            declaredStatuses: [400, 401, 404, 409],
            empty: false,
          },
          requestOptions,
        ).then((value) => value.data),
      pause: (input: SessionGoalPauseInput, requestOptions?: RequestOptions) =>
        request<{ readonly data: SessionGoalPauseOutput }>(
          {
            method: "POST",
            path: `/api/session/${encodeURIComponent(input.sessionID)}/goal/${encodeURIComponent(input.goalID)}/pause`,
            query: { directory: input["directory"], workspace: input["workspace"] },
            body: { expectedRevision: input["expectedRevision"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404, 409],
            empty: false,
          },
          requestOptions,
        ).then((value) => value.data),
      resume: (input: SessionGoalResumeInput, requestOptions?: RequestOptions) =>
        request<{ readonly data: SessionGoalResumeOutput }>(
          {
            method: "POST",
            path: `/api/session/${encodeURIComponent(input.sessionID)}/goal/${encodeURIComponent(input.goalID)}/resume`,
            query: { directory: input["directory"], workspace: input["workspace"] },
            body: { expectedRevision: input["expectedRevision"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404, 409],
            empty: false,
          },
          requestOptions,
        ).then((value) => value.data),
      cancel: (input: SessionGoalCancelInput, requestOptions?: RequestOptions) =>
        request<{ readonly data: SessionGoalCancelOutput }>(
          {
            method: "POST",
            path: `/api/session/${encodeURIComponent(input.sessionID)}/goal/${encodeURIComponent(input.goalID)}/cancel`,
            query: { directory: input["directory"], workspace: input["workspace"] },
            body: { expectedRevision: input["expectedRevision"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404, 409],
            empty: false,
          },
          requestOptions,
        ).then((value) => value.data),
      confirm: (input: SessionGoalConfirmInput, requestOptions?: RequestOptions) =>
        request<{ readonly data: SessionGoalConfirmOutput }>(
          {
            method: "POST",
            path: `/api/session/${encodeURIComponent(input.sessionID)}/goal/${encodeURIComponent(input.goalID)}/confirm`,
            query: { directory: input["directory"], workspace: input["workspace"] },
            body: {
              expectedRevision: input["expectedRevision"],
              evidenceIDs: input["evidenceIDs"],
              evidenceSetDigest: input["evidenceSetDigest"],
            },
            successStatus: 200,
            declaredStatuses: [400, 401, 404, 409],
            empty: false,
          },
          requestOptions,
        ).then((value) => value.data),
    },
    sessionCommunication: {
      send: (input: SessionCommunicationSendInput, requestOptions?: RequestOptions) =>
        request<{ readonly data: SessionCommunicationSendOutput }>(
          {
            method: "POST",
            path: `/api/session/${encodeURIComponent(input.sessionID)}/communication`,
            query: { directory: input["directory"], workspace: input["workspace"] },
            body: input["payload"],
            successStatus: 200,
            declaredStatuses: [400, 401, 404, 409, 503],
            empty: false,
          },
          requestOptions,
        ).then((value) => value.data),
      reply: (input: SessionCommunicationReplyInput, requestOptions?: RequestOptions) =>
        request<{ readonly data: SessionCommunicationReplyOutput }>(
          {
            method: "POST",
            path: `/api/session/${encodeURIComponent(input.sessionID)}/communication/${encodeURIComponent(input.communicationID)}/reply`,
            query: { directory: input["directory"], workspace: input["workspace"] },
            body: input["payload"],
            successStatus: 200,
            declaredStatuses: [400, 401, 404, 409, 503],
            empty: false,
          },
          requestOptions,
        ).then((value) => value.data),
      read: (input: SessionCommunicationReadInput, requestOptions?: RequestOptions) =>
        request<{ readonly data: SessionCommunicationReadOutput }>(
          {
            method: "GET",
            path: `/api/session/${encodeURIComponent(input.sessionID)}/communication/${encodeURIComponent(input.communicationID)}`,
            query: { directory: input["directory"], workspace: input["workspace"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404, 409, 503],
            empty: false,
          },
          requestOptions,
        ).then((value) => value.data),
      list: (input: SessionCommunicationListInput, requestOptions?: RequestOptions) =>
        request<{ readonly data: SessionCommunicationListOutput }>(
          {
            method: "GET",
            path: `/api/session/${encodeURIComponent(input.sessionID)}/communication`,
            query: {
              directory: input["directory"],
              workspace: input["workspace"],
              cursor: input["cursor"],
              limit: input["limit"],
            },
            successStatus: 200,
            declaredStatuses: [400, 401, 404, 409, 503],
            empty: false,
          },
          requestOptions,
        ).then((value) => value.data),
    },
    message: {
      list: (input: MessageListInput, requestOptions?: RequestOptions) =>
        request<MessageListOutput>(
          {
            method: "GET",
            path: `/api/session/${encodeURIComponent(input.sessionID)}/message`,
            query: { limit: input["limit"], order: input["order"], cursor: input["cursor"], type: input["type"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404, 500],
            empty: false,
          },
          requestOptions,
        ),
    },
    model: {
      group: {
        definition: {
          get: (input?: ModelGroupDefinitionGetInput, requestOptions?: RequestOptions) =>
            request<ModelGroupDefinitionGetOutput>(
              {
                method: "GET",
                path: `/api/model/group`,
                query: { location: input?.["location"], groupID: input?.["groupID"] },
                successStatus: 200,
                declaredStatuses: [400, 401, 404, 503],
                empty: false,
              },
              requestOptions,
            ),
          save: (input: ModelGroupDefinitionSaveInput, requestOptions?: RequestOptions) =>
            request<ModelGroupDefinitionSaveOutput>(
              {
                method: "POST",
                path: `/api/model/group`,
                query: { location: input["location"] },
                body: input["payload"],
                successStatus: 200,
                declaredStatuses: [400, 401, 404, 503],
                empty: false,
              },
              requestOptions,
            ),
          remove: (input: ModelGroupDefinitionRemoveInput, requestOptions?: RequestOptions) =>
            request<ModelGroupDefinitionRemoveOutput>(
              {
                method: "DELETE",
                path: `/api/model/group`,
                query: { location: input["location"] },
                body: input["payload"],
                successStatus: 200,
                declaredStatuses: [400, 401, 404, 503],
                empty: false,
              },
              requestOptions,
            ),
        },
      },
      list: (input?: ModelListInput, requestOptions?: RequestOptions) =>
        request<ModelListOutput>(
          {
            method: "GET",
            path: `/api/model`,
            query: { location: input?.["location"], scope: input?.["scope"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404, 503],
            empty: false,
          },
          requestOptions,
        ),
      default: (input?: ModelDefaultInput, requestOptions?: RequestOptions) =>
        request<ModelDefaultOutput>(
          {
            method: "GET",
            path: `/api/model/default`,
            query: { location: input?.["location"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404, 503],
            empty: false,
          },
          requestOptions,
        ),
    },
    generate: {
      text: (input: GenerateTextInput, requestOptions?: RequestOptions) =>
        request<{ readonly data: GenerateTextOutput }>(
          {
            method: "POST",
            path: `/api/experimental/generate`,
            body: { prompt: input["prompt"], model: input["model"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404, 503],
            empty: false,
          },
          requestOptions,
        ).then((value) => value.data),
    },
    provider: {
      list: (input?: ProviderListInput, requestOptions?: RequestOptions) =>
        request<ProviderListOutput>(
          {
            method: "GET",
            path: `/api/provider`,
            query: { location: input?.["location"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404, 503],
            empty: false,
          },
          requestOptions,
        ),
      discovery: {
        get: (input: ProviderDiscoveryGetInput, requestOptions?: RequestOptions) =>
          request<ProviderDiscoveryGetOutput>(
            {
              method: "GET",
              path: `/api/provider/discovery`,
              query: { location: input["location"], providerID: input["providerID"], connection: input["connection"] },
              successStatus: 200,
              declaredStatuses: [400, 401, 404, 503],
              empty: false,
            },
            requestOptions,
          ),
        preview: (input: ProviderDiscoveryPreviewInput, requestOptions?: RequestOptions) =>
          request<ProviderDiscoveryPreviewOutput>(
            {
              method: "POST",
              path: `/api/provider/discovery/preview`,
              query: { location: input["location"] },
              body: {
                providerID: input["providerID"],
                definition: input["definition"],
                credential: input["credential"],
                list: input["list"],
              },
              successStatus: 200,
              declaredStatuses: [400, 401, 404, 503],
              empty: false,
            },
            requestOptions,
          ),
        refresh: (input: ProviderDiscoveryRefreshInput, requestOptions?: RequestOptions) =>
          request<ProviderDiscoveryRefreshOutput>(
            {
              method: "POST",
              path: `/api/provider/discovery/refresh`,
              query: { location: input["location"] },
              body: { providerID: input["providerID"], connection: input["connection"], force: input["force"] },
              successStatus: 200,
              declaredStatuses: [400, 401, 404, 503],
              empty: false,
            },
            requestOptions,
          ),
      },
      definition: {
        get: (input?: ProviderDefinitionGetInput, requestOptions?: RequestOptions) =>
          request<ProviderDefinitionGetOutput>(
            {
              method: "GET",
              path: `/api/provider/definition`,
              query: { location: input?.["location"], providerID: input?.["providerID"] },
              successStatus: 200,
              declaredStatuses: [400, 401, 404, 503],
              empty: false,
            },
            requestOptions,
          ),
        save: (input: ProviderDefinitionSaveInput, requestOptions?: RequestOptions) =>
          request<ProviderDefinitionSaveOutput>(
            {
              method: "POST",
              path: `/api/provider/definition`,
              query: { location: input["location"] },
              body: {
                providerID: input["providerID"],
                submissionID: input["submissionID"],
                target: input["target"],
                expectedDigest: input["expectedDigest"],
                patch: input["patch"],
                connection: input["connection"],
                connectionPatch: input["connectionPatch"],
                credential: input["credential"],
              },
              successStatus: 200,
              declaredStatuses: [400, 401, 404, 503],
              empty: false,
            },
            requestOptions,
          ),
        remove: (input: ProviderDefinitionRemoveInput, requestOptions?: RequestOptions) =>
          request<ProviderDefinitionRemoveOutput>(
            {
              method: "DELETE",
              path: `/api/provider/definition`,
              query: { location: input["location"] },
              body: {
                providerID: input["providerID"],
                target: input["target"],
                expectedDigest: input["expectedDigest"],
              },
              successStatus: 200,
              declaredStatuses: [400, 401, 404, 503],
              empty: false,
            },
            requestOptions,
          ),
        probe: (input: ProviderDefinitionProbeInput, requestOptions?: RequestOptions) =>
          request<ProviderDefinitionProbeOutput>(
            {
              method: "POST",
              path: `/api/provider/definition/probe`,
              query: { location: input["location"] },
              body: {
                providerID: input["providerID"],
                definition: input["definition"],
                credential: input["credential"],
                modelID: input["modelID"],
                variant: input["variant"],
              },
              successStatus: 200,
              declaredStatuses: [400, 401, 403, 404, 409, 503],
              empty: false,
            },
            requestOptions,
          ),
      },
      get: (input: ProviderGetInput, requestOptions?: RequestOptions) =>
        request<ProviderGetOutput>(
          {
            method: "GET",
            path: `/api/provider/${encodeURIComponent(input.providerID)}`,
            query: { location: input["location"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404, 503],
            empty: false,
          },
          requestOptions,
        ),
    },
    integration: {
      list: (input?: IntegrationListInput, requestOptions?: RequestOptions) =>
        request<IntegrationListOutput>(
          {
            method: "GET",
            path: `/api/integration`,
            query: { location: input?.["location"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404],
            empty: false,
          },
          requestOptions,
        ),
      get: (input: IntegrationGetInput, requestOptions?: RequestOptions) =>
        request<IntegrationGetOutput>(
          {
            method: "GET",
            path: `/api/integration/${encodeURIComponent(input.integrationID)}`,
            query: { location: input["location"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404],
            empty: false,
          },
          requestOptions,
        ),
      wellknown: {
        add: (input: IntegrationWellknownAddInput, requestOptions?: RequestOptions) =>
          request<IntegrationWellknownAddOutput>(
            {
              method: "POST",
              path: `/api/experimental/integration/wellknown`,
              query: { location: input["location"] },
              body: { url: input["url"] },
              successStatus: 204,
              declaredStatuses: [400, 401, 404],
              empty: true,
            },
            requestOptions,
          ),
      },
      connect: {
        key: (input: IntegrationConnectKeyInput, requestOptions?: RequestOptions) =>
          request<IntegrationConnectKeyOutput>(
            {
              method: "POST",
              path: `/api/integration/${encodeURIComponent(input.integrationID)}/connect/key`,
              query: { location: input["location"] },
              body: {
                submissionID: input["submissionID"],
                key: input["key"],
                answer: input["answer"],
                label: input["label"],
                activate: input["activate"],
              },
              successStatus: 200,
              declaredStatuses: [400, 401, 404],
              empty: false,
            },
            requestOptions,
          ),
        external: (input: IntegrationConnectExternalInput, requestOptions?: RequestOptions) =>
          request<IntegrationConnectExternalOutput>(
            {
              method: "POST",
              path: `/api/integration/${encodeURIComponent(input.integrationID)}/connect/external`,
              query: { location: input["location"] },
              body: { methodID: input["methodID"], answer: input["answer"], label: input["label"] },
              successStatus: 204,
              declaredStatuses: [400, 401, 404],
              empty: true,
            },
            requestOptions,
          ),
      },
      oauth: {
        connect: (input: IntegrationOauthConnectInput, requestOptions?: RequestOptions) =>
          request<IntegrationOauthConnectOutput>(
            {
              method: "POST",
              path: `/api/integration/${encodeURIComponent(input.integrationID)}/connect/oauth`,
              query: { location: input["location"] },
              body: { methodID: input["methodID"], answer: input["answer"], label: input["label"] },
              successStatus: 200,
              declaredStatuses: [400, 401, 404],
              empty: false,
            },
            requestOptions,
          ),
        status: (input: IntegrationOauthStatusInput, requestOptions?: RequestOptions) =>
          request<IntegrationOauthStatusOutput>(
            {
              method: "GET",
              path: `/api/integration/${encodeURIComponent(input.integrationID)}/connect/oauth/${encodeURIComponent(input.attemptID)}`,
              query: { location: input["location"] },
              successStatus: 200,
              declaredStatuses: [400, 401, 404],
              empty: false,
            },
            requestOptions,
          ),
        complete: (input: IntegrationOauthCompleteInput, requestOptions?: RequestOptions) =>
          request<IntegrationOauthCompleteOutput>(
            {
              method: "POST",
              path: `/api/integration/${encodeURIComponent(input.integrationID)}/connect/oauth/${encodeURIComponent(input.attemptID)}/complete`,
              query: { location: input["location"] },
              body: { code: input["code"] },
              successStatus: 204,
              declaredStatuses: [400, 401, 404],
              empty: true,
            },
            requestOptions,
          ),
        cancel: (input: IntegrationOauthCancelInput, requestOptions?: RequestOptions) =>
          request<IntegrationOauthCancelOutput>(
            {
              method: "DELETE",
              path: `/api/integration/${encodeURIComponent(input.integrationID)}/connect/oauth/${encodeURIComponent(input.attemptID)}`,
              query: { location: input["location"] },
              successStatus: 204,
              declaredStatuses: [400, 401, 404],
              empty: true,
            },
            requestOptions,
          ),
      },
      command: {
        connect: (input: IntegrationCommandConnectInput, requestOptions?: RequestOptions) =>
          request<IntegrationCommandConnectOutput>(
            {
              method: "POST",
              path: `/api/integration/${encodeURIComponent(input.integrationID)}/connect/command`,
              query: { location: input["location"] },
              body: { methodID: input["methodID"], label: input["label"] },
              successStatus: 200,
              declaredStatuses: [400, 401, 404],
              empty: false,
            },
            requestOptions,
          ),
        status: (input: IntegrationCommandStatusInput, requestOptions?: RequestOptions) =>
          request<IntegrationCommandStatusOutput>(
            {
              method: "GET",
              path: `/api/integration/${encodeURIComponent(input.integrationID)}/connect/command/${encodeURIComponent(input.attemptID)}`,
              query: { location: input["location"] },
              successStatus: 200,
              declaredStatuses: [400, 401, 404],
              empty: false,
            },
            requestOptions,
          ),
        cancel: (input: IntegrationCommandCancelInput, requestOptions?: RequestOptions) =>
          request<IntegrationCommandCancelOutput>(
            {
              method: "DELETE",
              path: `/api/integration/${encodeURIComponent(input.integrationID)}/connect/command/${encodeURIComponent(input.attemptID)}`,
              query: { location: input["location"] },
              successStatus: 204,
              declaredStatuses: [400, 401, 404],
              empty: true,
            },
            requestOptions,
          ),
      },
    },
    mcp: {
      list: (input?: McpListInput, requestOptions?: RequestOptions) =>
        request<McpListOutput>(
          {
            method: "GET",
            path: `/api/mcp`,
            query: { location: input?.["location"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404],
            empty: false,
          },
          requestOptions,
        ),
      add: (input: McpAddInput, requestOptions?: RequestOptions) =>
        request<McpAddOutput>(
          {
            method: "PUT",
            path: `/api/experimental/mcp/${encodeURIComponent(input.server)}`,
            query: { location: input["location"] },
            body: { config: input["config"] },
            successStatus: 204,
            declaredStatuses: [400, 401, 404],
            empty: true,
          },
          requestOptions,
        ),
      remove: (input: McpRemoveInput, requestOptions?: RequestOptions) =>
        request<McpRemoveOutput>(
          {
            method: "DELETE",
            path: `/api/experimental/mcp/${encodeURIComponent(input.server)}`,
            query: { location: input["location"] },
            successStatus: 204,
            declaredStatuses: [400, 401, 404],
            empty: true,
          },
          requestOptions,
        ),
      connect: (input: McpConnectInput, requestOptions?: RequestOptions) =>
        request<McpConnectOutput>(
          {
            method: "POST",
            path: `/api/experimental/mcp/${encodeURIComponent(input.server)}/connect`,
            query: { location: input["location"] },
            successStatus: 204,
            declaredStatuses: [400, 401, 404],
            empty: true,
          },
          requestOptions,
        ),
      disconnect: (input: McpDisconnectInput, requestOptions?: RequestOptions) =>
        request<McpDisconnectOutput>(
          {
            method: "POST",
            path: `/api/experimental/mcp/${encodeURIComponent(input.server)}/disconnect`,
            query: { location: input["location"] },
            successStatus: 204,
            declaredStatuses: [400, 401, 404],
            empty: true,
          },
          requestOptions,
        ),
      resource: {
        catalog: (input?: McpResourceCatalogInput, requestOptions?: RequestOptions) =>
          request<McpResourceCatalogOutput>(
            {
              method: "GET",
              path: `/api/mcp/resource`,
              query: { location: input?.["location"] },
              successStatus: 200,
              declaredStatuses: [400, 401, 404],
              empty: false,
            },
            requestOptions,
          ),
      },
    },
    credential: {
      list: (requestOptions?: RequestOptions) =>
        request<{ readonly data: CredentialListOutput }>(
          { method: "GET", path: `/api/credential`, successStatus: 200, declaredStatuses: [400, 401], empty: false },
          requestOptions,
        ).then((value) => value.data),
      create: (input: CredentialCreateInput, requestOptions?: RequestOptions) =>
        request<{ readonly data: CredentialCreateOutput }>(
          {
            method: "POST",
            path: `/api/credential`,
            body: {
              id: input["id"],
              integrationID: input["integrationID"],
              label: input["label"],
              value: input["value"],
              activate: input["activate"],
            },
            successStatus: 200,
            declaredStatuses: [400, 401, 409],
            empty: false,
          },
          requestOptions,
        ).then((value) => value.data),
      update: (input: CredentialUpdateInput, requestOptions?: RequestOptions) =>
        request<CredentialUpdateOutput>(
          {
            method: "PATCH",
            path: `/api/credential/${encodeURIComponent(input.credentialID)}`,
            body: { label: input["label"] },
            successStatus: 204,
            declaredStatuses: [400, 401],
            empty: true,
          },
          requestOptions,
        ),
      activate: (input: CredentialActivateInput, requestOptions?: RequestOptions) =>
        request<CredentialActivateOutput>(
          {
            method: "POST",
            path: `/api/credential/${encodeURIComponent(input.credentialID)}/activate`,
            successStatus: 204,
            declaredStatuses: [400, 401],
            empty: true,
          },
          requestOptions,
        ),
      remove: (input: CredentialRemoveInput, requestOptions?: RequestOptions) =>
        request<CredentialRemoveOutput>(
          {
            method: "DELETE",
            path: `/api/credential/${encodeURIComponent(input.credentialID)}`,
            successStatus: 204,
            declaredStatuses: [400, 401],
            empty: true,
          },
          requestOptions,
        ),
    },
    project: {
      list: (requestOptions?: RequestOptions) =>
        request<ProjectListOutput>(
          { method: "GET", path: `/api/project`, successStatus: 200, declaredStatuses: [400, 401, 404], empty: false },
          requestOptions,
        ),
      update: (input: ProjectUpdateInput, requestOptions?: RequestOptions) =>
        request<ProjectUpdateOutput>(
          {
            method: "PATCH",
            path: `/api/project/${encodeURIComponent(input.projectID)}`,
            body: {
              canonical: input["canonical"],
              name: input["name"],
              icon: input["icon"],
              commands: input["commands"],
            },
            successStatus: 200,
            declaredStatuses: [400, 401, 404],
            empty: false,
          },
          requestOptions,
        ),
    },
    form: {
      list: (input?: FormListInput, requestOptions?: RequestOptions) =>
        request<FormListOutput>(
          {
            method: "GET",
            path: `/api/form`,
            query: { location: input?.["location"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404],
            empty: false,
          },
          requestOptions,
        ),
    },
    permission: {
      request: {
        list: (input?: PermissionRequestListInput, requestOptions?: RequestOptions) =>
          request<PermissionRequestListOutput>(
            {
              method: "GET",
              path: `/api/permission/request`,
              query: { location: input?.["location"] },
              successStatus: 200,
              declaredStatuses: [400, 401, 404],
              empty: false,
            },
            requestOptions,
          ),
      },
      saved: {
        list: (input?: PermissionSavedListInput, requestOptions?: RequestOptions) =>
          request<{ readonly data: PermissionSavedListOutput }>(
            {
              method: "GET",
              path: `/api/permission/saved`,
              query: { projectID: input?.["projectID"] },
              successStatus: 200,
              declaredStatuses: [400, 401, 404],
              empty: false,
            },
            requestOptions,
          ).then((value) => value.data),
        remove: (input: PermissionSavedRemoveInput, requestOptions?: RequestOptions) =>
          request<PermissionSavedRemoveOutput>(
            {
              method: "DELETE",
              path: `/api/permission/saved/${encodeURIComponent(input.id)}`,
              successStatus: 204,
              declaredStatuses: [400, 401, 404],
              empty: true,
            },
            requestOptions,
          ),
      },
      create: (input: PermissionCreateInput, requestOptions?: RequestOptions) =>
        request<{ readonly data: PermissionCreateOutput }>(
          {
            method: "POST",
            path: `/api/session/${encodeURIComponent(input.sessionID)}/permission`,
            body: {
              id: input["id"],
              action: input["action"],
              resources: input["resources"],
              save: input["save"],
              metadata: input["metadata"],
              source: input["source"],
              agent: input["agent"],
            },
            successStatus: 200,
            declaredStatuses: [400, 401, 404],
            empty: false,
          },
          requestOptions,
        ).then((value) => value.data),
      list: (input: PermissionListInput, requestOptions?: RequestOptions) =>
        request<{ readonly data: PermissionListOutput }>(
          {
            method: "GET",
            path: `/api/session/${encodeURIComponent(input.sessionID)}/permission`,
            successStatus: 200,
            declaredStatuses: [400, 401, 404],
            empty: false,
          },
          requestOptions,
        ).then((value) => value.data),
      get: (input: PermissionGetInput, requestOptions?: RequestOptions) =>
        request<{ readonly data: PermissionGetOutput }>(
          {
            method: "GET",
            path: `/api/session/${encodeURIComponent(input.sessionID)}/permission/${encodeURIComponent(input.requestID)}`,
            successStatus: 200,
            declaredStatuses: [400, 401, 404],
            empty: false,
          },
          requestOptions,
        ).then((value) => value.data),
      reply: (input: PermissionReplyInput, requestOptions?: RequestOptions) =>
        request<PermissionReplyOutput>(
          {
            method: "POST",
            path: `/api/session/${encodeURIComponent(input.sessionID)}/permission/${encodeURIComponent(input.requestID)}/reply`,
            body: { decision: input["decision"], message: input["message"] },
            successStatus: 204,
            declaredStatuses: [400, 401, 404],
            empty: true,
          },
          requestOptions,
        ),
    },
    file: {
      read: (input: FileReadInput, requestOptions?: RequestOptions) =>
        request<FileReadOutput>(
          {
            method: "GET",
            path: `/api/fs/read/${encodePath(input.path)}`,
            query: { location: input["location"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404],
            empty: false,
            binary: true,
          },
          requestOptions,
        ),
      list: (input?: FileListInput, requestOptions?: RequestOptions) =>
        request<FileListOutput>(
          {
            method: "GET",
            path: `/api/fs/list`,
            query: { location: input?.["location"], path: input?.["path"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404],
            empty: false,
          },
          requestOptions,
        ),
      find: (input: FileFindInput, requestOptions?: RequestOptions) =>
        request<FileFindOutput>(
          {
            method: "GET",
            path: `/api/fs/find`,
            query: { location: input["location"], query: input["query"], type: input["type"], limit: input["limit"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404],
            empty: false,
          },
          requestOptions,
        ),
      write: (input: FileWriteInput, requestOptions?: RequestOptions) =>
        request<FileWriteOutput>(
          {
            method: "POST",
            path: `/api/experimental/fs/write`,
            query: { location: input["location"], path: input["path"] },
            body: input["payload"],
            successStatus: 200,
            declaredStatuses: [400, 401, 404],
            empty: false,
            binaryBody: true,
          },
          requestOptions,
        ),
    },
    command: {
      list: (input?: CommandListInput, requestOptions?: RequestOptions) =>
        request<CommandListOutput>(
          {
            method: "GET",
            path: `/api/command`,
            query: { location: input?.["location"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404],
            empty: false,
          },
          requestOptions,
        ),
    },
    skill: {
      list: (input?: SkillListInput, requestOptions?: RequestOptions) =>
        request<SkillListOutput>(
          {
            method: "GET",
            path: `/api/skill`,
            query: { location: input?.["location"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404],
            empty: false,
          },
          requestOptions,
        ),
    },
    rpc: {
      call: (input: RpcCallInput, requestOptions?: RequestOptions) =>
        request<RpcCallOutput>(
          {
            method: "POST",
            path: `/api/rpc/${encodeURIComponent(input.rpcID)}/${encodeURIComponent(input.method)}`,
            query: { location: input["location"] },
            body: { input: input["input"], managed: input["managed"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404, 500],
            empty: false,
          },
          requestOptions,
        ),
    },
    event: {
      subscribe: Object.assign(
        (requestOptions?: RequestOptions): AsyncIterable<EventSubscribeOutput> =>
          sse(
            { method: "GET", path: `/api/event`, successStatus: 200, declaredStatuses: [400, 401], empty: false },
            decodeEventSubscribeSse,
            requestOptions,
          ),
        {
          raw: (requestOptions?: RequestOptions): AsyncIterable<unknown> =>
            sse(
              { method: "GET", path: `/api/event`, successStatus: 200, declaredStatuses: [400, 401], empty: false },
              (value: unknown) => value,
              requestOptions,
            ),
        },
      ),
    },
    pty: {
      list: (input?: PtyListInput, requestOptions?: RequestOptions) =>
        request<PtyListOutput>(
          {
            method: "GET",
            path: `/api/pty`,
            query: { location: input?.["location"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404],
            empty: false,
          },
          requestOptions,
        ),
      create: (input?: PtyCreateInput, requestOptions?: RequestOptions) =>
        request<PtyCreateOutput>(
          {
            method: "POST",
            path: `/api/pty`,
            query: { location: input?.["location"] },
            body: {
              command: input?.["command"],
              args: input?.["args"],
              cwd: input?.["cwd"],
              title: input?.["title"],
              env: input?.["env"],
            },
            successStatus: 200,
            declaredStatuses: [400, 401, 404],
            empty: false,
          },
          requestOptions,
        ),
      get: (input: PtyGetInput, requestOptions?: RequestOptions) =>
        request<PtyGetOutput>(
          {
            method: "GET",
            path: `/api/pty/${encodeURIComponent(input.ptyID)}`,
            query: { location: input["location"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404],
            empty: false,
          },
          requestOptions,
        ),
      update: (input: PtyUpdateInput, requestOptions?: RequestOptions) =>
        request<PtyUpdateOutput>(
          {
            method: "PUT",
            path: `/api/pty/${encodeURIComponent(input.ptyID)}`,
            query: { location: input["location"] },
            body: { title: input["title"], size: input["size"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404],
            empty: false,
          },
          requestOptions,
        ),
      remove: (input: PtyRemoveInput, requestOptions?: RequestOptions) =>
        request<PtyRemoveOutput>(
          {
            method: "DELETE",
            path: `/api/pty/${encodeURIComponent(input.ptyID)}`,
            query: { location: input["location"] },
            successStatus: 204,
            declaredStatuses: [400, 401, 404],
            empty: true,
          },
          requestOptions,
        ),
      connect: {
        token: (input: PtyConnectTokenInput, requestOptions?: RequestOptions) =>
          request<PtyConnectTokenOutput>(
            {
              method: "POST",
              path: `/api/pty/${encodeURIComponent(input.ptyID)}/connect-token`,
              query: { location: input["location"] },
              headers: { "x-omnixa-ticket": input["x-omnixa-ticket"] },
              successStatus: 200,
              declaredStatuses: [400, 401, 403, 404],
              empty: false,
            },
            requestOptions,
          ),
      },
    },
    experimental: {
      persistentPty: {
        read: (input: ExperimentalPersistentPtyReadInput, requestOptions?: RequestOptions) =>
          request<{ readonly data: ExperimentalPersistentPtyReadOutput }>(
            {
              method: "GET",
              path: `/api/experimental/session/${encodeURIComponent(input.sessionID)}/terminal/read`,
              query: { lines: input["lines"] },
              successStatus: 200,
              declaredStatuses: [400, 401, 503],
              empty: false,
            },
            requestOptions,
          ).then((value) => value.data),
        list: (input: ExperimentalPersistentPtyListInput, requestOptions?: RequestOptions) =>
          request<{ readonly data: ExperimentalPersistentPtyListOutput }>(
            {
              method: "GET",
              path: `/api/experimental/session/${encodeURIComponent(input.sessionID)}/terminal`,
              successStatus: 200,
              declaredStatuses: [400, 401, 503],
              empty: false,
            },
            requestOptions,
          ).then((value) => value.data),
        create: (input: ExperimentalPersistentPtyCreateInput, requestOptions?: RequestOptions) =>
          request<{ readonly data: ExperimentalPersistentPtyCreateOutput }>(
            {
              method: "POST",
              path: `/api/experimental/session/${encodeURIComponent(input.sessionID)}/terminal`,
              body: {
                command: input["command"],
                args: input["args"],
                cwd: input["cwd"],
                title: input["title"],
                env: input["env"],
                size: input["size"],
              },
              successStatus: 200,
              declaredStatuses: [400, 401, 503],
              empty: false,
            },
            requestOptions,
          ).then((value) => value.data),
        shutdown: (requestOptions?: RequestOptions) =>
          request<ExperimentalPersistentPtyShutdownOutput>(
            {
              method: "POST",
              path: `/api/experimental/persistent-pty/shutdown`,
              successStatus: 204,
              declaredStatuses: [400, 401, 503],
              empty: true,
            },
            requestOptions,
          ),
        handoff: (requestOptions?: RequestOptions) =>
          request<ExperimentalPersistentPtyHandoffOutput>(
            {
              method: "POST",
              path: `/api/experimental/persistent-pty/handoff`,
              successStatus: 200,
              declaredStatuses: [400, 401, 503],
              empty: false,
            },
            requestOptions,
          ),
        get: (input: ExperimentalPersistentPtyGetInput, requestOptions?: RequestOptions) =>
          request<{ readonly data: ExperimentalPersistentPtyGetOutput }>(
            {
              method: "GET",
              path: `/api/experimental/persistent-pty/${encodeURIComponent(input.ptyID)}`,
              successStatus: 200,
              declaredStatuses: [400, 401, 404, 503],
              empty: false,
            },
            requestOptions,
          ).then((value) => value.data),
        update: (input: ExperimentalPersistentPtyUpdateInput, requestOptions?: RequestOptions) =>
          request<{ readonly data: ExperimentalPersistentPtyUpdateOutput }>(
            {
              method: "PUT",
              path: `/api/experimental/persistent-pty/${encodeURIComponent(input.ptyID)}`,
              body: { attachmentID: input["attachmentID"], size: input["size"] },
              successStatus: 200,
              declaredStatuses: [400, 401, 404, 503],
              empty: false,
            },
            requestOptions,
          ).then((value) => value.data),
        snapshot: (input: ExperimentalPersistentPtySnapshotInput, requestOptions?: RequestOptions) =>
          request<{ readonly data: ExperimentalPersistentPtySnapshotOutput }>(
            {
              method: "GET",
              path: `/api/experimental/persistent-pty/${encodeURIComponent(input.ptyID)}/snapshot`,
              successStatus: 200,
              declaredStatuses: [400, 401, 404, 503],
              empty: false,
            },
            requestOptions,
          ).then((value) => value.data),
        remove: (input: ExperimentalPersistentPtyRemoveInput, requestOptions?: RequestOptions) =>
          request<ExperimentalPersistentPtyRemoveOutput>(
            {
              method: "DELETE",
              path: `/api/experimental/persistent-pty/${encodeURIComponent(input.ptyID)}`,
              successStatus: 204,
              declaredStatuses: [400, 401, 404, 503],
              empty: true,
            },
            requestOptions,
          ),
        connectToken: (input: ExperimentalPersistentPtyConnectTokenInput, requestOptions?: RequestOptions) =>
          request<{ readonly data: ExperimentalPersistentPtyConnectTokenOutput }>(
            {
              method: "POST",
              path: `/api/experimental/persistent-pty/${encodeURIComponent(input.ptyID)}/connect-token`,
              headers: { "x-omnixa-ticket": input["x-omnixa-ticket"] },
              successStatus: 200,
              declaredStatuses: [400, 401, 403, 404, 503],
              empty: false,
            },
            requestOptions,
          ).then((value) => value.data),
      },
    },
    shell: {
      list: (input?: ShellListInput, requestOptions?: RequestOptions) =>
        request<ShellListOutput>(
          {
            method: "GET",
            path: `/api/shell`,
            query: { location: input?.["location"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404],
            empty: false,
          },
          requestOptions,
        ),
      create: (input: ShellCreateInput, requestOptions?: RequestOptions) =>
        request<ShellCreateOutput>(
          {
            method: "POST",
            path: `/api/shell`,
            query: { location: input["location"] },
            body: {
              command: input["command"],
              cwd: input["cwd"],
              timeout: input["timeout"],
              metadata: input["metadata"],
            },
            successStatus: 200,
            declaredStatuses: [400, 401, 404],
            empty: false,
          },
          requestOptions,
        ),
      get: (input: ShellGetInput, requestOptions?: RequestOptions) =>
        request<ShellGetOutput>(
          {
            method: "GET",
            path: `/api/shell/${encodeURIComponent(input.id)}`,
            query: { location: input["location"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404],
            empty: false,
          },
          requestOptions,
        ),
      output: (input: ShellOutputInput, requestOptions?: RequestOptions) =>
        request<ShellOutputOutput>(
          {
            method: "GET",
            path: `/api/shell/${encodeURIComponent(input.id)}/output`,
            query: { location: input["location"], cursor: input["cursor"], limit: input["limit"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404],
            empty: false,
          },
          requestOptions,
        ),
      remove: (input: ShellRemoveInput, requestOptions?: RequestOptions) =>
        request<ShellRemoveOutput>(
          {
            method: "DELETE",
            path: `/api/shell/${encodeURIComponent(input.id)}`,
            query: { location: input["location"] },
            successStatus: 204,
            declaredStatuses: [400, 401, 404],
            empty: true,
          },
          requestOptions,
        ),
    },
    reference: {
      list: (input?: ReferenceListInput, requestOptions?: RequestOptions) =>
        request<ReferenceListOutput>(
          {
            method: "GET",
            path: `/api/reference`,
            query: { location: input?.["location"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404],
            empty: false,
          },
          requestOptions,
        ),
    },
    worktree: {
      list: (input: WorktreeListInput, requestOptions?: RequestOptions) =>
        request<WorktreeListOutput>(
          {
            method: "GET",
            path: `/api/worktree`,
            query: { projectID: input["projectID"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404],
            empty: false,
          },
          requestOptions,
        ),
      create: (input: WorktreeCreateInput, requestOptions?: RequestOptions) =>
        request<WorktreeCreateOutput>(
          {
            method: "POST",
            path: `/api/worktree`,
            body: {
              projectID: input["projectID"],
              from: input["from"],
              branch: input["branch"],
              directory: input["directory"],
              name: input["name"],
            },
            successStatus: 200,
            declaredStatuses: [400, 401, 404],
            empty: false,
          },
          requestOptions,
        ),
      remove: (input: WorktreeRemoveInput, requestOptions?: RequestOptions) =>
        request<WorktreeRemoveOutput>(
          {
            method: "DELETE",
            path: `/api/worktree`,
            body: { projectID: input["projectID"], directory: input["directory"], force: input["force"] },
            successStatus: 204,
            declaredStatuses: [400, 401, 404],
            empty: true,
          },
          requestOptions,
        ),
      refresh: (input: WorktreeRefreshInput, requestOptions?: RequestOptions) =>
        request<WorktreeRefreshOutput>(
          {
            method: "POST",
            path: `/api/worktree/refresh`,
            body: { projectID: input["projectID"] },
            successStatus: 204,
            declaredStatuses: [400, 401, 404],
            empty: true,
          },
          requestOptions,
        ),
    },
    vcs: {
      init: (input?: VcsInitInput, requestOptions?: RequestOptions) =>
        request<VcsInitOutput>(
          {
            method: "POST",
            path: `/api/vcs/init`,
            query: { location: input?.["location"], provider: input?.["provider"] },
            successStatus: 204,
            declaredStatuses: [400, 401, 404, 409, 501, 503],
            empty: true,
          },
          requestOptions,
        ),
      get: (input?: VcsGetInput, requestOptions?: RequestOptions) =>
        request<VcsGetOutput>(
          {
            method: "GET",
            path: `/api/vcs`,
            query: { location: input?.["location"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404],
            empty: false,
          },
          requestOptions,
        ),
      base: (input?: VcsBaseInput, requestOptions?: RequestOptions) =>
        request<VcsBaseOutput>(
          {
            method: "GET",
            path: `/api/vcs/base`,
            query: { location: input?.["location"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404, 503],
            empty: false,
          },
          requestOptions,
        ),
      status: (input?: VcsStatusInput, requestOptions?: RequestOptions) =>
        request<VcsStatusOutput>(
          {
            method: "GET",
            path: `/api/vcs/status`,
            query: { location: input?.["location"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404],
            empty: false,
          },
          requestOptions,
        ),
      branch: {
        list: (input?: VcsBranchListInput, requestOptions?: RequestOptions) =>
          request<VcsBranchListOutput>(
            {
              method: "GET",
              path: `/api/vcs/branch`,
              query: { location: input?.["location"], search: input?.["search"], limit: input?.["limit"] },
              successStatus: 200,
              declaredStatuses: [400, 401, 404],
              empty: false,
            },
            requestOptions,
          ),
      },
      diff: (input: VcsDiffInput, requestOptions?: RequestOptions) =>
        request<VcsDiffOutput>(
          {
            method: "GET",
            path: `/api/vcs/diff`,
            query: { location: input["location"], mode: input["mode"], base: input["base"], context: input["context"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404, 503],
            empty: false,
          },
          requestOptions,
        ),
    },
    debug: {
      location: {
        list: (requestOptions?: RequestOptions) =>
          request<DebugLocationListOutput>(
            {
              method: "GET",
              path: `/api/debug/location`,
              successStatus: 200,
              declaredStatuses: [400, 401],
              empty: false,
            },
            requestOptions,
          ),
        evict: (input?: DebugLocationEvictInput, requestOptions?: RequestOptions) =>
          request<DebugLocationEvictOutput>(
            {
              method: "DELETE",
              path: `/api/debug/location`,
              query: { location: input?.["location"] },
              successStatus: 204,
              declaredStatuses: [400, 401],
              empty: true,
            },
            requestOptions,
          ),
      },
    },
    migration: {
      v1: {
        status: (requestOptions?: RequestOptions) =>
          request<MigrationV1StatusOutput>(
            {
              method: "GET",
              path: `/api/experimental/migration/v1`,
              successStatus: 200,
              declaredStatuses: [400, 401],
              empty: false,
            },
            requestOptions,
          ),
      },
    },
    websearch: {
      providers: (input?: WebsearchProvidersInput, requestOptions?: RequestOptions) =>
        request<WebsearchProvidersOutput>(
          {
            method: "GET",
            path: `/api/websearch/provider`,
            query: { location: input?.["location"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404, 503],
            empty: false,
          },
          requestOptions,
        ),
      query: (input: WebsearchQueryInput, requestOptions?: RequestOptions) =>
        request<WebsearchQueryOutput>(
          {
            method: "POST",
            path: `/api/websearch`,
            query: { location: input["location"] },
            body: { query: input["query"], providerID: input["providerID"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404, 503],
            empty: false,
          },
          requestOptions,
        ),
    },
    config: {
      get: (input?: ConfigGetInput, requestOptions?: RequestOptions) =>
        request<ConfigGetOutput>(
          {
            method: "GET",
            path: `/api/config`,
            query: { location: input?.["location"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404],
            empty: false,
          },
          requestOptions,
        ),
      shells: (requestOptions?: RequestOptions) =>
        request<ConfigShellsOutput>(
          {
            method: "GET",
            path: `/api/config/shell`,
            successStatus: 200,
            declaredStatuses: [400, 401, 404],
            empty: false,
          },
          requestOptions,
        ),
      update: (input?: ConfigUpdateInput, requestOptions?: RequestOptions) =>
        request<ConfigUpdateOutput>(
          {
            method: "PATCH",
            path: `/api/experimental/config`,
            body: { shell: input?.["shell"], delegated_cli_model: input?.["delegated_cli_model"] },
            successStatus: 204,
            declaredStatuses: [400, 401, 404],
            empty: true,
          },
          requestOptions,
        ),
    },
    "prompt-asset": {
      list: (input?: PromptAssetListInput, requestOptions?: RequestOptions) =>
        request<PromptAssetListOutput>(
          {
            method: "GET",
            path: `/prompt-asset`,
            query: {
              directory: input?.["directory"],
              workspace: input?.["workspace"],
              search: input?.["search"],
              scope: input?.["scope"],
            },
            successStatus: 200,
            declaredStatuses: [400, 401, 404],
            empty: false,
          },
          requestOptions,
        ),
      content: (input: PromptAssetContentInput, requestOptions?: RequestOptions) =>
        request<PromptAssetContentOutput>(
          {
            method: "GET",
            path: `/prompt-asset/content`,
            query: {
              directory: input["directory"],
              workspace: input["workspace"],
              path: input["path"],
              scope: input["scope"],
            },
            successStatus: 200,
            declaredStatuses: [400, 401, 404],
            empty: false,
          },
          requestOptions,
        ),
      source: (input: PromptAssetSourceInput, requestOptions?: RequestOptions) =>
        request<PromptAssetSourceOutput>(
          {
            method: "GET",
            path: `/prompt-asset/source`,
            query: {
              directory: input["directory"],
              workspace: input["workspace"],
              path: input["path"],
              scope: input["scope"],
            },
            successStatus: 200,
            declaredStatuses: [400, 401, 404],
            empty: false,
          },
          requestOptions,
        ),
      inspect: (input: PromptAssetInspectInput, requestOptions?: RequestOptions) =>
        request<PromptAssetInspectOutput>(
          {
            method: "POST",
            path: `/session/${encodeURIComponent(input.sessionID)}/prompt-asset/inspect`,
            query: { directory: input["directory"], workspace: input["workspace"] },
            body: { candidate: input["candidate"], scope: input["scope"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
      apply: (input: PromptAssetApplyInput, requestOptions?: RequestOptions) =>
        request<PromptAssetApplyOutput>(
          {
            method: "POST",
            path: `/session/${encodeURIComponent(input.sessionID)}/prompt-asset/apply`,
            query: { directory: input["directory"], workspace: input["workspace"] },
            body: {
              candidate: input["candidate"],
              baseRevision: input["baseRevision"],
              overwrite: input["overwrite"],
              target: input["target"],
            },
            successStatus: 200,
            declaredStatuses: [400, 401, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
      delete: (input: PromptAssetDeleteInput, requestOptions?: RequestOptions) =>
        request<PromptAssetDeleteOutput>(
          {
            method: "POST",
            path: `/session/${encodeURIComponent(input.sessionID)}/prompt-asset/delete`,
            query: { directory: input["directory"], workspace: input["workspace"] },
            body: { relativePath: input["relativePath"], baseRevision: input["baseRevision"], target: input["target"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404, 409],
            empty: true,
          },
          requestOptions,
        ),
      remove: (input: PromptAssetRemoveInput, requestOptions?: RequestOptions) =>
        request<PromptAssetRemoveOutput>(
          {
            method: "POST",
            path: `/prompt-asset/delete`,
            query: { directory: input["directory"], workspace: input["workspace"] },
            body: { relativePath: input["relativePath"], baseRevision: input["baseRevision"], target: input["target"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404, 409],
            empty: true,
          },
          requestOptions,
        ),
    },
    "skill-asset": {
      list: (input?: SkillAssetListInput, requestOptions?: RequestOptions) =>
        request<SkillAssetListOutput>(
          {
            method: "GET",
            path: `/skill-asset`,
            query: {
              directory: input?.["directory"],
              workspace: input?.["workspace"],
              search: input?.["search"],
              scope: input?.["scope"],
            },
            successStatus: 200,
            declaredStatuses: [400, 401, 404],
            empty: false,
          },
          requestOptions,
        ),
      content: (input: SkillAssetContentInput, requestOptions?: RequestOptions) =>
        request<SkillAssetContentOutput>(
          {
            method: "GET",
            path: `/skill-asset/content`,
            query: {
              directory: input["directory"],
              workspace: input["workspace"],
              path: input["path"],
              scope: input["scope"],
            },
            successStatus: 200,
            declaredStatuses: [400, 401, 404],
            empty: false,
          },
          requestOptions,
        ),
      source: (input: SkillAssetSourceInput, requestOptions?: RequestOptions) =>
        request<SkillAssetSourceOutput>(
          {
            method: "GET",
            path: `/skill-asset/source`,
            query: {
              directory: input["directory"],
              workspace: input["workspace"],
              path: input["path"],
              scope: input["scope"],
            },
            successStatus: 200,
            declaredStatuses: [400, 401, 404],
            empty: false,
          },
          requestOptions,
        ),
      inspect: (input: SkillAssetInspectInput, requestOptions?: RequestOptions) =>
        request<SkillAssetInspectOutput>(
          {
            method: "POST",
            path: `/session/${encodeURIComponent(input.sessionID)}/skill-asset/inspect`,
            query: { directory: input["directory"], workspace: input["workspace"] },
            body: { candidate: input["candidate"], scope: input["scope"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
      apply: (input: SkillAssetApplyInput, requestOptions?: RequestOptions) =>
        request<SkillAssetApplyOutput>(
          {
            method: "POST",
            path: `/session/${encodeURIComponent(input.sessionID)}/skill-asset/apply`,
            query: { directory: input["directory"], workspace: input["workspace"] },
            body: {
              candidate: input["candidate"],
              baseRevision: input["baseRevision"],
              overwrite: input["overwrite"],
              target: input["target"],
            },
            successStatus: 200,
            declaredStatuses: [400, 401, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
      delete: (input: SkillAssetDeleteInput, requestOptions?: RequestOptions) =>
        request<SkillAssetDeleteOutput>(
          {
            method: "POST",
            path: `/session/${encodeURIComponent(input.sessionID)}/skill-asset/delete`,
            query: { directory: input["directory"], workspace: input["workspace"] },
            body: { relativePath: input["relativePath"], baseRevision: input["baseRevision"], target: input["target"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404, 409],
            empty: true,
          },
          requestOptions,
        ),
      remove: (input: SkillAssetRemoveInput, requestOptions?: RequestOptions) =>
        request<SkillAssetRemoveOutput>(
          {
            method: "POST",
            path: `/skill-asset/delete`,
            query: { directory: input["directory"], workspace: input["workspace"] },
            body: { relativePath: input["relativePath"], baseRevision: input["baseRevision"], target: input["target"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404, 409],
            empty: true,
          },
          requestOptions,
        ),
    },
    "mcp-asset": {
      list: (input?: McpAssetListInput, requestOptions?: RequestOptions) =>
        request<McpAssetListOutput>(
          {
            method: "GET",
            path: `/mcp-asset`,
            query: { directory: input?.["directory"], workspace: input?.["workspace"], search: input?.["search"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404],
            empty: false,
          },
          requestOptions,
        ),
      content: (input: McpAssetContentInput, requestOptions?: RequestOptions) =>
        request<McpAssetContentOutput>(
          {
            method: "GET",
            path: `/mcp-asset/content`,
            query: { directory: input["directory"], workspace: input["workspace"], path: input["path"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404],
            empty: false,
          },
          requestOptions,
        ),
      source: (input: McpAssetSourceInput, requestOptions?: RequestOptions) =>
        request<McpAssetSourceOutput>(
          {
            method: "GET",
            path: `/mcp-asset/source`,
            query: { directory: input["directory"], workspace: input["workspace"], path: input["path"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404],
            empty: false,
          },
          requestOptions,
        ),
      apply: (input: McpAssetApplyInput, requestOptions?: RequestOptions) =>
        request<McpAssetApplyOutput>(
          {
            method: "POST",
            path: `/session/${encodeURIComponent(input.sessionID)}/mcp-asset/apply`,
            query: { directory: input["directory"], workspace: input["workspace"] },
            body: { candidate: input["candidate"], baseRevision: input["baseRevision"], overwrite: input["overwrite"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
      delete: (input: McpAssetDeleteInput, requestOptions?: RequestOptions) =>
        request<McpAssetDeleteOutput>(
          {
            method: "POST",
            path: `/session/${encodeURIComponent(input.sessionID)}/mcp-asset/delete`,
            query: { directory: input["directory"], workspace: input["workspace"] },
            body: { relativePath: input["relativePath"], baseRevision: input["baseRevision"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404, 409],
            empty: true,
          },
          requestOptions,
        ),
      remove: (input: McpAssetRemoveInput, requestOptions?: RequestOptions) =>
        request<McpAssetRemoveOutput>(
          {
            method: "POST",
            path: `/mcp-asset/delete`,
            query: { directory: input["directory"], workspace: input["workspace"] },
            body: { relativePath: input["relativePath"], baseRevision: input["baseRevision"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404, 409],
            empty: true,
          },
          requestOptions,
        ),
    },
    "command-asset": {
      list: (input?: CommandAssetListInput, requestOptions?: RequestOptions) =>
        request<CommandAssetListOutput>(
          {
            method: "GET",
            path: `/command-asset`,
            query: {
              directory: input?.["directory"],
              workspace: input?.["workspace"],
              search: input?.["search"],
              scope: input?.["scope"],
            },
            successStatus: 200,
            declaredStatuses: [400, 401, 404],
            empty: false,
          },
          requestOptions,
        ),
      content: (input: CommandAssetContentInput, requestOptions?: RequestOptions) =>
        request<CommandAssetContentOutput>(
          {
            method: "GET",
            path: `/command-asset/content`,
            query: {
              directory: input["directory"],
              workspace: input["workspace"],
              path: input["path"],
              scope: input["scope"],
            },
            successStatus: 200,
            declaredStatuses: [400, 401, 404],
            empty: false,
          },
          requestOptions,
        ),
      source: (input: CommandAssetSourceInput, requestOptions?: RequestOptions) =>
        request<CommandAssetSourceOutput>(
          {
            method: "GET",
            path: `/command-asset/source`,
            query: {
              directory: input["directory"],
              workspace: input["workspace"],
              path: input["path"],
              scope: input["scope"],
            },
            successStatus: 200,
            declaredStatuses: [400, 401, 404],
            empty: false,
          },
          requestOptions,
        ),
      inspect: (input: CommandAssetInspectInput, requestOptions?: RequestOptions) =>
        request<CommandAssetInspectOutput>(
          {
            method: "POST",
            path: `/session/${encodeURIComponent(input.sessionID)}/command-asset/inspect`,
            query: { directory: input["directory"], workspace: input["workspace"] },
            body: { candidate: input["candidate"], scope: input["scope"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
      apply: (input: CommandAssetApplyInput, requestOptions?: RequestOptions) =>
        request<CommandAssetApplyOutput>(
          {
            method: "POST",
            path: `/session/${encodeURIComponent(input.sessionID)}/command-asset/apply`,
            query: { directory: input["directory"], workspace: input["workspace"] },
            body: {
              candidate: input["candidate"],
              baseRevision: input["baseRevision"],
              overwrite: input["overwrite"],
              target: input["target"],
            },
            successStatus: 200,
            declaredStatuses: [400, 401, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
      delete: (input: CommandAssetDeleteInput, requestOptions?: RequestOptions) =>
        request<CommandAssetDeleteOutput>(
          {
            method: "POST",
            path: `/session/${encodeURIComponent(input.sessionID)}/command-asset/delete`,
            query: { directory: input["directory"], workspace: input["workspace"] },
            body: { relativePath: input["relativePath"], baseRevision: input["baseRevision"], target: input["target"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404, 409],
            empty: true,
          },
          requestOptions,
        ),
      remove: (input: CommandAssetRemoveInput, requestOptions?: RequestOptions) =>
        request<CommandAssetRemoveOutput>(
          {
            method: "POST",
            path: `/command-asset/delete`,
            query: { directory: input["directory"], workspace: input["workspace"] },
            body: { relativePath: input["relativePath"], baseRevision: input["baseRevision"], target: input["target"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404, 409],
            empty: true,
          },
          requestOptions,
        ),
    },
    "agent-asset": {
      list: (input?: AgentAssetListInput, requestOptions?: RequestOptions) =>
        request<AgentAssetListOutput>(
          {
            method: "GET",
            path: `/agent-asset`,
            query: { directory: input?.["directory"], workspace: input?.["workspace"], search: input?.["search"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404],
            empty: false,
          },
          requestOptions,
        ),
      content: (input: AgentAssetContentInput, requestOptions?: RequestOptions) =>
        request<AgentAssetContentOutput>(
          {
            method: "GET",
            path: `/agent-asset/content`,
            query: { directory: input["directory"], workspace: input["workspace"], path: input["path"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404],
            empty: false,
          },
          requestOptions,
        ),
      source: (input: AgentAssetSourceInput, requestOptions?: RequestOptions) =>
        request<AgentAssetSourceOutput>(
          {
            method: "GET",
            path: `/agent-asset/source`,
            query: { directory: input["directory"], workspace: input["workspace"], path: input["path"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404],
            empty: false,
          },
          requestOptions,
        ),
      apply: (input: AgentAssetApplyInput, requestOptions?: RequestOptions) =>
        request<AgentAssetApplyOutput>(
          {
            method: "POST",
            path: `/session/${encodeURIComponent(input.sessionID)}/agent-asset/apply`,
            query: { directory: input["directory"], workspace: input["workspace"] },
            body: { candidate: input["candidate"], baseRevision: input["baseRevision"], overwrite: input["overwrite"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
      delete: (input: AgentAssetDeleteInput, requestOptions?: RequestOptions) =>
        request<AgentAssetDeleteOutput>(
          {
            method: "POST",
            path: `/session/${encodeURIComponent(input.sessionID)}/agent-asset/delete`,
            query: { directory: input["directory"], workspace: input["workspace"] },
            body: { relativePath: input["relativePath"], baseRevision: input["baseRevision"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404, 409],
            empty: true,
          },
          requestOptions,
        ),
      remove: (input: AgentAssetRemoveInput, requestOptions?: RequestOptions) =>
        request<AgentAssetRemoveOutput>(
          {
            method: "POST",
            path: `/agent-asset/delete`,
            query: { directory: input["directory"], workspace: input["workspace"] },
            body: { relativePath: input["relativePath"], baseRevision: input["baseRevision"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404, 409],
            empty: true,
          },
          requestOptions,
        ),
    },
    "plugin-asset": {
      list: (input?: PluginAssetListInput, requestOptions?: RequestOptions) =>
        request<PluginAssetListOutput>(
          {
            method: "GET",
            path: `/plugin-asset`,
            query: { directory: input?.["directory"], workspace: input?.["workspace"], search: input?.["search"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404],
            empty: false,
          },
          requestOptions,
        ),
      content: (input: PluginAssetContentInput, requestOptions?: RequestOptions) =>
        request<PluginAssetContentOutput>(
          {
            method: "GET",
            path: `/plugin-asset/content`,
            query: { directory: input["directory"], workspace: input["workspace"], path: input["path"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404],
            empty: false,
          },
          requestOptions,
        ),
      source: (input: PluginAssetSourceInput, requestOptions?: RequestOptions) =>
        request<PluginAssetSourceOutput>(
          {
            method: "GET",
            path: `/plugin-asset/source`,
            query: { directory: input["directory"], workspace: input["workspace"], path: input["path"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404],
            empty: false,
          },
          requestOptions,
        ),
      apply: (input: PluginAssetApplyInput, requestOptions?: RequestOptions) =>
        request<PluginAssetApplyOutput>(
          {
            method: "POST",
            path: `/session/${encodeURIComponent(input.sessionID)}/plugin-asset/apply`,
            query: { directory: input["directory"], workspace: input["workspace"] },
            body: { candidate: input["candidate"], baseRevision: input["baseRevision"], overwrite: input["overwrite"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
      delete: (input: PluginAssetDeleteInput, requestOptions?: RequestOptions) =>
        request<PluginAssetDeleteOutput>(
          {
            method: "POST",
            path: `/session/${encodeURIComponent(input.sessionID)}/plugin-asset/delete`,
            query: { directory: input["directory"], workspace: input["workspace"] },
            body: { relativePath: input["relativePath"], baseRevision: input["baseRevision"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404, 409],
            empty: true,
          },
          requestOptions,
        ),
      remove: (input: PluginAssetRemoveInput, requestOptions?: RequestOptions) =>
        request<PluginAssetRemoveOutput>(
          {
            method: "POST",
            path: `/plugin-asset/delete`,
            query: { directory: input["directory"], workspace: input["workspace"] },
            body: { relativePath: input["relativePath"], baseRevision: input["baseRevision"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404, 409],
            empty: true,
          },
          requestOptions,
        ),
    },
    "workflow-asset": {
      list: (input?: WorkflowAssetListInput, requestOptions?: RequestOptions) =>
        request<WorkflowAssetListOutput>(
          {
            method: "GET",
            path: `/workflow-asset`,
            query: { directory: input?.["directory"], workspace: input?.["workspace"], search: input?.["search"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404],
            empty: false,
          },
          requestOptions,
        ),
      content: (input: WorkflowAssetContentInput, requestOptions?: RequestOptions) =>
        request<WorkflowAssetContentOutput>(
          {
            method: "GET",
            path: `/workflow-asset/content`,
            query: { directory: input["directory"], workspace: input["workspace"], path: input["path"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404],
            empty: false,
          },
          requestOptions,
        ),
      source: (input: WorkflowAssetSourceInput, requestOptions?: RequestOptions) =>
        request<WorkflowAssetSourceOutput>(
          {
            method: "GET",
            path: `/workflow-asset/source`,
            query: { directory: input["directory"], workspace: input["workspace"], path: input["path"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404],
            empty: false,
          },
          requestOptions,
        ),
      apply: (input: WorkflowAssetApplyInput, requestOptions?: RequestOptions) =>
        request<WorkflowAssetApplyOutput>(
          {
            method: "POST",
            path: `/session/${encodeURIComponent(input.sessionID)}/workflow-asset/apply`,
            query: { directory: input["directory"], workspace: input["workspace"] },
            body: { candidate: input["candidate"], baseRevision: input["baseRevision"], overwrite: input["overwrite"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
      delete: (input: WorkflowAssetDeleteInput, requestOptions?: RequestOptions) =>
        request<WorkflowAssetDeleteOutput>(
          {
            method: "POST",
            path: `/session/${encodeURIComponent(input.sessionID)}/workflow-asset/delete`,
            query: { directory: input["directory"], workspace: input["workspace"] },
            body: { relativePath: input["relativePath"], baseRevision: input["baseRevision"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404, 409],
            empty: true,
          },
          requestOptions,
        ),
      remove: (input: WorkflowAssetRemoveInput, requestOptions?: RequestOptions) =>
        request<WorkflowAssetRemoveOutput>(
          {
            method: "POST",
            path: `/workflow-asset/delete`,
            query: { directory: input["directory"], workspace: input["workspace"] },
            body: { relativePath: input["relativePath"], baseRevision: input["baseRevision"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404, 409],
            empty: true,
          },
          requestOptions,
        ),
    },
    "custom-profile": {
      list: (input?: CustomProfileListInput, requestOptions?: RequestOptions) =>
        request<CustomProfileListOutput>(
          {
            method: "GET",
            path: `/custom-profile`,
            query: { directory: input?.["directory"], workspace: input?.["workspace"], search: input?.["search"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404],
            empty: false,
          },
          requestOptions,
        ),
      content: (input: CustomProfileContentInput, requestOptions?: RequestOptions) =>
        request<CustomProfileContentOutput>(
          {
            method: "GET",
            path: `/custom-profile/content`,
            query: { directory: input["directory"], workspace: input["workspace"], path: input["path"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404],
            empty: false,
          },
          requestOptions,
        ),
      proposal: (input: CustomProfileProposalInput, requestOptions?: RequestOptions) =>
        request<CustomProfileProposalOutput>(
          {
            method: "GET",
            path: `/session/${encodeURIComponent(input.sessionID)}/custom-profile/proposal`,
            query: {
              directory: input["directory"],
              workspace: input["workspace"],
              messageID: input["messageID"],
              id: input["id"],
            },
            successStatus: 200,
            declaredStatuses: [400, 401, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
      apply: (input: CustomProfileApplyInput, requestOptions?: RequestOptions) =>
        request<CustomProfileApplyOutput>(
          {
            method: "POST",
            path: `/custom-profile/apply`,
            query: { directory: input["directory"], workspace: input["workspace"] },
            body: { candidate: input["candidate"], baseRevision: input["baseRevision"], overwrite: input["overwrite"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404, 409, 500],
            empty: false,
          },
          requestOptions,
        ),
      delete: (input: CustomProfileDeleteInput, requestOptions?: RequestOptions) =>
        request<CustomProfileDeleteOutput>(
          {
            method: "POST",
            path: `/session/${encodeURIComponent(input.sessionID)}/custom-profile/delete`,
            query: { directory: input["directory"], workspace: input["workspace"] },
            body: { relativePath: input["relativePath"], baseRevision: input["baseRevision"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404, 409, 500],
            empty: false,
          },
          requestOptions,
        ),
      remove: (input: CustomProfileRemoveInput, requestOptions?: RequestOptions) =>
        request<CustomProfileRemoveOutput>(
          {
            method: "POST",
            path: `/custom-profile/delete`,
            query: { directory: input["directory"], workspace: input["workspace"] },
            body: { relativePath: input["relativePath"], baseRevision: input["baseRevision"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404, 409, 500],
            empty: false,
          },
          requestOptions,
        ),
    },
    "custom-composition": {
      plan: (input: CustomCompositionPlanInput, requestOptions?: RequestOptions) =>
        request<CustomCompositionPlanOutput>(
          {
            method: "POST",
            path: `/custom-composition/plan`,
            query: { directory: input["directory"], workspace: input["workspace"] },
            body: input["payload"],
            successStatus: 200,
            declaredStatuses: [400, 401, 404, 422],
            empty: false,
          },
          requestOptions,
        ),
      start: (input: CustomCompositionStartInput, requestOptions?: RequestOptions) =>
        request<CustomCompositionStartOutput>(
          {
            method: "POST",
            path: `/custom-composition/start`,
            query: { directory: input["directory"], workspace: input["workspace"] },
            body: input["payload"],
            successStatus: 200,
            declaredStatuses: [400, 401, 404, 409, 422],
            empty: false,
          },
          requestOptions,
        ),
      adopt: (input: CustomCompositionAdoptInput, requestOptions?: RequestOptions) =>
        request<CustomCompositionAdoptOutput>(
          {
            method: "POST",
            path: `/custom-composition/adopt`,
            query: { directory: input["directory"], workspace: input["workspace"] },
            body: input["payload"],
            successStatus: 200,
            declaredStatuses: [400, 401, 404, 409, 422],
            empty: false,
          },
          requestOptions,
        ),
      upgrade: (input: CustomCompositionUpgradeInput, requestOptions?: RequestOptions) =>
        request<CustomCompositionUpgradeOutput>(
          {
            method: "POST",
            path: `/custom-composition/upgrade`,
            query: { directory: input["directory"], workspace: input["workspace"] },
            body: input["payload"],
            successStatus: 200,
            declaredStatuses: [400, 401, 404, 409, 422],
            empty: false,
          },
          requestOptions,
        ),
      health: (input: CustomCompositionHealthInput, requestOptions?: RequestOptions) =>
        request<CustomCompositionHealthOutput>(
          {
            method: "GET",
            path: `/custom-composition/health`,
            query: { directory: input["directory"], workspace: input["workspace"], path: input["path"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404],
            empty: false,
          },
          requestOptions,
        ),
      references: (input: CustomCompositionReferencesInput, requestOptions?: RequestOptions) =>
        request<CustomCompositionReferencesOutput>(
          {
            method: "GET",
            path: `/custom-composition/references`,
            query: {
              directory: input["directory"],
              workspace: input["workspace"],
              kind: input["kind"],
              path: input["path"],
              scope: input["scope"],
              targetRoot: input["targetRoot"],
            },
            successStatus: 200,
            declaredStatuses: [400, 401, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
    },
    memory: {
      list: (requestOptions?: RequestOptions) =>
        request<MemoryListOutput>(
          { method: "GET", path: `/memory`, successStatus: 200, declaredStatuses: [400, 401, 404], empty: false },
          requestOptions,
        ),
      pending: (requestOptions?: RequestOptions) =>
        request<MemoryPendingOutput>(
          {
            method: "GET",
            path: `/memory/pending`,
            successStatus: 200,
            declaredStatuses: [400, 401, 404],
            empty: false,
          },
          requestOptions,
        ),
      propose: (input: MemoryProposeInput, requestOptions?: RequestOptions) =>
        request<MemoryProposeOutput>(
          {
            method: "POST",
            path: `/memory`,
            body: {
              content: input["content"],
              source: input["source"],
              trustLevel: input["trustLevel"],
              sensitivityLevel: input["sensitivityLevel"],
              sourceSessionID: input["sourceSessionID"],
              sourceMessageID: input["sourceMessageID"],
            },
            successStatus: 200,
            declaredStatuses: [400, 401, 404],
            empty: false,
          },
          requestOptions,
        ),
      confirm: (input: MemoryConfirmInput, requestOptions?: RequestOptions) =>
        request<MemoryConfirmOutput>(
          {
            method: "POST",
            path: `/memory/${encodeURIComponent(input.id)}/confirm`,
            query: { expectedRevision: input["expectedRevision"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
      reject: (input: MemoryRejectInput, requestOptions?: RequestOptions) =>
        request<MemoryRejectOutput>(
          {
            method: "POST",
            path: `/memory/${encodeURIComponent(input.id)}/reject`,
            query: { expectedRevision: input["expectedRevision"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
      edit: (input: MemoryEditInput, requestOptions?: RequestOptions) =>
        request<MemoryEditOutput>(
          {
            method: "POST",
            path: `/memory/${encodeURIComponent(input.id)}`,
            body: {
              content: input["content"],
              trustLevel: input["trustLevel"],
              sensitivityLevel: input["sensitivityLevel"],
              expectedRevision: input["expectedRevision"],
            },
            successStatus: 200,
            declaredStatuses: [400, 401, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
      remove: (input: MemoryRemoveInput, requestOptions?: RequestOptions) =>
        request<MemoryRemoveOutput>(
          {
            method: "POST",
            path: `/memory/${encodeURIComponent(input.id)}/remove`,
            query: { expectedRevision: input["expectedRevision"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
    },
    kb: {
      list: (input?: KbListInput, requestOptions?: RequestOptions) =>
        request<KbListOutput>(
          {
            method: "GET",
            path: `/kb`,
            query: { scope: input?.["scope"], limit: input?.["limit"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404],
            empty: false,
          },
          requestOptions,
        ),
      get: (input: KbGetInput, requestOptions?: RequestOptions) =>
        request<KbGetOutput>(
          {
            method: "GET",
            path: `/kb/${encodeURIComponent(input.id)}`,
            query: { scope: input["scope"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404],
            empty: false,
          },
          requestOptions,
        ),
      create: (input: KbCreateInput, requestOptions?: RequestOptions) =>
        request<KbCreateOutput>(
          {
            method: "POST",
            path: `/kb`,
            body: {
              title: input["title"],
              content: input["content"],
              scope: input["scope"],
              tags: input["tags"],
              aliases: input["aliases"],
              format: input["format"],
            },
            successStatus: 200,
            declaredStatuses: [400, 401, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
      update: (input: KbUpdateInput, requestOptions?: RequestOptions) =>
        request<KbUpdateOutput>(
          {
            method: "POST",
            path: `/kb/${encodeURIComponent(input.id)}`,
            body: { title: input["title"], content: input["content"], tags: input["tags"], aliases: input["aliases"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
      remove: (input: KbRemoveInput, requestOptions?: RequestOptions) =>
        request<KbRemoveOutput>(
          {
            method: "POST",
            path: `/kb/${encodeURIComponent(input.id)}/remove`,
            successStatus: 200,
            declaredStatuses: [400, 401, 404, 409],
            empty: true,
          },
          requestOptions,
        ),
      backlinks: (input: KbBacklinksInput, requestOptions?: RequestOptions) =>
        request<KbBacklinksOutput>(
          {
            method: "GET",
            path: `/kb/${encodeURIComponent(input.id)}/backlinks`,
            query: { scope: input["scope"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404],
            empty: false,
          },
          requestOptions,
        ),
      dangling: (input?: KbDanglingInput, requestOptions?: RequestOptions) =>
        request<KbDanglingOutput>(
          {
            method: "GET",
            path: `/kb/dangling`,
            query: { scope: input?.["scope"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404],
            empty: false,
          },
          requestOptions,
        ),
      search: (input: KbSearchInput, requestOptions?: RequestOptions) =>
        request<KbSearchOutput>(
          {
            method: "GET",
            path: `/kb/search`,
            query: { query: input["query"], scope: input["scope"], limit: input["limit"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404],
            empty: false,
          },
          requestOptions,
        ),
    },
    notebook: {
      list: (requestOptions?: RequestOptions) =>
        request<NotebookListOutput>(
          { method: "GET", path: `/notebook`, successStatus: 200, declaredStatuses: [400, 401, 404], empty: false },
          requestOptions,
        ),
      create: (input: NotebookCreateInput, requestOptions?: RequestOptions) =>
        request<NotebookCreateOutput>(
          {
            method: "POST",
            path: `/notebook`,
            body: { title: input["title"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404],
            empty: false,
          },
          requestOptions,
        ),
      get: (input: NotebookGetInput, requestOptions?: RequestOptions) =>
        request<NotebookGetOutput>(
          {
            method: "GET",
            path: `/notebook/${encodeURIComponent(input.id)}`,
            successStatus: 200,
            declaredStatuses: [400, 401, 404],
            empty: false,
          },
          requestOptions,
        ),
      sources: (input: NotebookSourcesInput, requestOptions?: RequestOptions) =>
        request<NotebookSourcesOutput>(
          {
            method: "GET",
            path: `/notebook/${encodeURIComponent(input.id)}/sources`,
            successStatus: 200,
            declaredStatuses: [400, 401, 404],
            empty: false,
          },
          requestOptions,
        ),
      searchSources: (input: NotebookSearchSourcesInput, requestOptions?: RequestOptions) =>
        request<NotebookSearchSourcesOutput>(
          {
            method: "GET",
            path: `/notebook/${encodeURIComponent(input.id)}/sources/search`,
            query: { query: input["query"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404],
            empty: false,
          },
          requestOptions,
        ),
      addTextSource: (input: NotebookAddTextSourceInput, requestOptions?: RequestOptions) =>
        request<NotebookAddTextSourceOutput>(
          {
            method: "POST",
            path: `/notebook/${encodeURIComponent(input.id)}/sources`,
            body: { title: input["title"], content: input["content"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404],
            empty: false,
          },
          requestOptions,
        ),
      getSource: (input: NotebookGetSourceInput, requestOptions?: RequestOptions) =>
        request<NotebookGetSourceOutput>(
          {
            method: "GET",
            path: `/notebook/${encodeURIComponent(input.id)}/sources/${encodeURIComponent(input.sourceID)}`,
            successStatus: 200,
            declaredStatuses: [400, 401, 404],
            empty: false,
          },
          requestOptions,
        ),
      reviseSource: (input: NotebookReviseSourceInput, requestOptions?: RequestOptions) =>
        request<NotebookReviseSourceOutput>(
          {
            method: "POST",
            path: `/notebook/${encodeURIComponent(input.id)}/sources/${encodeURIComponent(input.sourceID)}`,
            body: { content: input["content"], title: input["title"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404],
            empty: false,
          },
          requestOptions,
        ),
      getVersion: (input: NotebookGetVersionInput, requestOptions?: RequestOptions) =>
        request<NotebookGetVersionOutput>(
          {
            method: "GET",
            path: `/notebook/${encodeURIComponent(input.id)}/versions/${encodeURIComponent(input.versionID)}`,
            successStatus: 200,
            declaredStatuses: [400, 401, 404],
            empty: false,
          },
          requestOptions,
        ),
      removeSource: (input: NotebookRemoveSourceInput, requestOptions?: RequestOptions) =>
        request<NotebookRemoveSourceOutput>(
          {
            method: "POST",
            path: `/notebook/${encodeURIComponent(input.id)}/sources/${encodeURIComponent(input.sourceID)}/remove`,
            successStatus: 200,
            declaredStatuses: [400, 401, 404],
            empty: true,
          },
          requestOptions,
        ),
      notes: (input: NotebookNotesInput, requestOptions?: RequestOptions) =>
        request<NotebookNotesOutput>(
          {
            method: "GET",
            path: `/notebook/${encodeURIComponent(input.id)}/notes`,
            successStatus: 200,
            declaredStatuses: [400, 401, 404],
            empty: false,
          },
          requestOptions,
        ),
      saveNote: (input: NotebookSaveNoteInput, requestOptions?: RequestOptions) =>
        request<NotebookSaveNoteOutput>(
          {
            method: "POST",
            path: `/notebook/${encodeURIComponent(input.id)}/notes`,
            body: { title: input["title"], content: input["content"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404],
            empty: false,
          },
          requestOptions,
        ),
      ask: (input: NotebookAskInput, requestOptions?: RequestOptions) =>
        request<NotebookAskOutput>(
          {
            method: "POST",
            path: `/notebook/${encodeURIComponent(input.id)}/ask`,
            body: {
              intentID: input["intentID"],
              prompt: input["prompt"],
              sourceIDs: input["sourceIDs"],
              segmentIDs: input["segmentIDs"],
            },
            successStatus: 200,
            declaredStatuses: [400, 401, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
      generateStudio: (input: NotebookGenerateStudioInput, requestOptions?: RequestOptions) =>
        request<NotebookGenerateStudioOutput>(
          {
            method: "POST",
            path: `/notebook/${encodeURIComponent(input.id)}/studio`,
            body: {
              intentID: input["intentID"],
              format: input["format"],
              prompt: input["prompt"],
              sourceIDs: input["sourceIDs"],
              segmentIDs: input["segmentIDs"],
            },
            successStatus: 200,
            declaredStatuses: [400, 401, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
      runs: (input: NotebookRunsInput, requestOptions?: RequestOptions) =>
        request<NotebookRunsOutput>(
          {
            method: "GET",
            path: `/notebook/${encodeURIComponent(input.id)}/runs`,
            successStatus: 200,
            declaredStatuses: [400, 401, 404],
            empty: false,
          },
          requestOptions,
        ),
      getRun: (input: NotebookGetRunInput, requestOptions?: RequestOptions) =>
        request<NotebookGetRunOutput>(
          {
            method: "GET",
            path: `/notebook/${encodeURIComponent(input.id)}/runs/${encodeURIComponent(input.runID)}`,
            successStatus: 200,
            declaredStatuses: [400, 401, 404],
            empty: false,
          },
          requestOptions,
        ),
      saveArtifact: (input: NotebookSaveArtifactInput, requestOptions?: RequestOptions) =>
        request<NotebookSaveArtifactOutput>(
          {
            method: "POST",
            path: `/notebook/${encodeURIComponent(input.id)}/runs/${encodeURIComponent(input.runID)}/save`,
            body: { title: input["title"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
      artifacts: (input: NotebookArtifactsInput, requestOptions?: RequestOptions) =>
        request<NotebookArtifactsOutput>(
          {
            method: "GET",
            path: `/notebook/${encodeURIComponent(input.id)}/artifacts`,
            successStatus: 200,
            declaredStatuses: [400, 401, 404],
            empty: false,
          },
          requestOptions,
        ),
      previewPromote: (input: NotebookPreviewPromoteInput, requestOptions?: RequestOptions) =>
        request<NotebookPreviewPromoteOutput>(
          {
            method: "POST",
            path: `/notebook/${encodeURIComponent(input.id)}/promote/preview`,
            body: {
              sourceKind: input["sourceKind"],
              sourceID: input["sourceID"],
              title: input["title"],
              scope: input["scope"],
            },
            successStatus: 200,
            declaredStatuses: [400, 401, 404],
            empty: false,
          },
          requestOptions,
        ),
      confirmPromote: (input: NotebookConfirmPromoteInput, requestOptions?: RequestOptions) =>
        request<NotebookConfirmPromoteOutput>(
          {
            method: "POST",
            path: `/notebook/${encodeURIComponent(input.id)}/promote`,
            body: {
              expectedRevision: input["expectedRevision"],
              intentID: input["intentID"],
              sourceKind: input["sourceKind"],
              sourceID: input["sourceID"],
              title: input["title"],
              scope: input["scope"],
            },
            successStatus: 200,
            declaredStatuses: [400, 401, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
    },
    schedule: {
      pending: (input?: SchedulePendingInput, requestOptions?: RequestOptions) =>
        request<SchedulePendingOutput>(
          {
            method: "GET",
            path: `/schedule/pending`,
            query: { directory: input?.["directory"], workspace: input?.["workspace"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404],
            empty: false,
          },
          requestOptions,
        ),
      list: (input: ScheduleListInput, requestOptions?: RequestOptions) =>
        request<ScheduleListOutput>(
          {
            method: "GET",
            path: `/schedule/${encodeURIComponent(input.sessionID)}`,
            query: { directory: input["directory"], workspace: input["workspace"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404],
            empty: false,
          },
          requestOptions,
        ),
      cancel: (input: ScheduleCancelInput, requestOptions?: RequestOptions) =>
        request<ScheduleCancelOutput>(
          {
            method: "POST",
            path: `/schedule/${encodeURIComponent(input.id)}/cancel`,
            query: { directory: input["directory"], workspace: input["workspace"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404],
            empty: false,
          },
          requestOptions,
        ),
      create: (input: ScheduleCreateInput, requestOptions?: RequestOptions) =>
        request<ScheduleCreateOutput>(
          {
            method: "POST",
            path: `/schedule/rule`,
            query: { directory: input["directory"], workspace: input["workspace"] },
            body: input["payload"],
            successStatus: 200,
            declaredStatuses: [400, 401, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
      rules: (input: ScheduleRulesInput, requestOptions?: RequestOptions) =>
        request<ScheduleRulesOutput>(
          {
            method: "GET",
            path: `/schedule/rules/${encodeURIComponent(input.sessionID)}`,
            query: { directory: input["directory"], workspace: input["workspace"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404],
            empty: false,
          },
          requestOptions,
        ),
      rule: (input: ScheduleRuleInput, requestOptions?: RequestOptions) =>
        request<ScheduleRuleOutput>(
          {
            method: "GET",
            path: `/schedule/rule/${encodeURIComponent(input.id)}`,
            query: { directory: input["directory"], workspace: input["workspace"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404],
            empty: false,
          },
          requestOptions,
        ),
      edit: (input: ScheduleEditInput, requestOptions?: RequestOptions) =>
        request<ScheduleEditOutput>(
          {
            method: "PATCH",
            path: `/schedule/rule/${encodeURIComponent(input.id)}`,
            query: { directory: input["directory"], workspace: input["workspace"] },
            body: input["payload"],
            successStatus: 200,
            declaredStatuses: [400, 401, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
      pause: (input: SchedulePauseInput, requestOptions?: RequestOptions) =>
        request<SchedulePauseOutput>(
          {
            method: "POST",
            path: `/schedule/rule/${encodeURIComponent(input.id)}/pause`,
            query: { directory: input["directory"], workspace: input["workspace"] },
            body: input["payload"],
            successStatus: 200,
            declaredStatuses: [400, 401, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
      resume: (input: ScheduleResumeInput, requestOptions?: RequestOptions) =>
        request<ScheduleResumeOutput>(
          {
            method: "POST",
            path: `/schedule/rule/${encodeURIComponent(input.id)}/resume`,
            query: { directory: input["directory"], workspace: input["workspace"] },
            body: input["payload"],
            successStatus: 200,
            declaredStatuses: [400, 401, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
      cancelRule: (input: ScheduleCancelRuleInput, requestOptions?: RequestOptions) =>
        request<ScheduleCancelRuleOutput>(
          {
            method: "POST",
            path: `/schedule/rule/${encodeURIComponent(input.id)}/cancel`,
            query: { directory: input["directory"], workspace: input["workspace"] },
            body: input["payload"],
            successStatus: 200,
            declaredStatuses: [400, 401, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
      runOnce: (input: ScheduleRunOnceInput, requestOptions?: RequestOptions) =>
        request<ScheduleRunOnceOutput>(
          {
            method: "POST",
            path: `/schedule/rule/${encodeURIComponent(input.id)}/run`,
            query: { directory: input["directory"], workspace: input["workspace"] },
            body: input["payload"],
            successStatus: 200,
            declaredStatuses: [400, 401, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
      runs: (input: ScheduleRunsInput, requestOptions?: RequestOptions) =>
        request<ScheduleRunsOutput>(
          {
            method: "GET",
            path: `/schedule/rule/${encodeURIComponent(input.id)}/runs`,
            query: { directory: input["directory"], workspace: input["workspace"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404],
            empty: false,
          },
          requestOptions,
        ),
      cancelRun: (input: ScheduleCancelRunInput, requestOptions?: RequestOptions) =>
        request<ScheduleCancelRunOutput>(
          {
            method: "POST",
            path: `/schedule/run/${encodeURIComponent(input.occurrenceID)}/cancel`,
            query: { directory: input["directory"], workspace: input["workspace"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
      delivery: {
        recent: (input?: ScheduleDeliveryRecentInput, requestOptions?: RequestOptions) =>
          request<ScheduleDeliveryRecentOutput>(
            {
              method: "GET",
              path: `/delivery/recent`,
              query: { directory: input?.["directory"], workspace: input?.["workspace"], limit: input?.["limit"] },
              successStatus: 200,
              declaredStatuses: [400, 401, 404],
              empty: false,
            },
            requestOptions,
          ),
        inbox: (input: ScheduleDeliveryInboxInput, requestOptions?: RequestOptions) =>
          request<ScheduleDeliveryInboxOutput>(
            {
              method: "GET",
              path: `/delivery/${encodeURIComponent(input.sessionID)}`,
              query: { directory: input["directory"], workspace: input["workspace"] },
              successStatus: 200,
              declaredStatuses: [400, 401, 404],
              empty: false,
            },
            requestOptions,
          ),
        read: (input: ScheduleDeliveryReadInput, requestOptions?: RequestOptions) =>
          request<ScheduleDeliveryReadOutput>(
            {
              method: "POST",
              path: `/delivery/${encodeURIComponent(input.deliveryKey)}/read`,
              query: { directory: input["directory"], workspace: input["workspace"] },
              successStatus: 200,
              declaredStatuses: [400, 401, 404],
              empty: true,
            },
            requestOptions,
          ),
      },
    },
    "import-parser": {
      parse: (input: ImportParserParseInput, requestOptions?: RequestOptions) =>
        request<ImportParserParseOutput>(
          {
            method: "POST",
            path: `/import-asset/parse`,
            body: { content: input["content"] },
            successStatus: 200,
            declaredStatuses: [400, 401],
            empty: false,
          },
          requestOptions,
        ),
    },
    "agent-task": {
      list: (input?: AgentTaskListInput, requestOptions?: RequestOptions) =>
        request<AgentTaskListOutput>(
          {
            method: "GET",
            path: `/agent-task`,
            query: { directory: input?.["directory"], workspace: input?.["workspace"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404],
            empty: false,
          },
          requestOptions,
        ),
    },
    "work-artifact": {
      status: (input: WorkArtifactStatusInput, requestOptions?: RequestOptions) =>
        request<WorkArtifactStatusOutput>(
          {
            method: "GET",
            path: `/session/${encodeURIComponent(input.sessionID)}/work-artifact`,
            query: { directory: input["directory"], workspace: input["workspace"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
      apply: (input: WorkArtifactApplyInput, requestOptions?: RequestOptions) =>
        request<WorkArtifactApplyOutput>(
          {
            method: "POST",
            path: `/session/${encodeURIComponent(input.sessionID)}/work-artifact/apply`,
            query: { directory: input["directory"], workspace: input["workspace"] },
            body: {
              messageID: input["messageID"],
              expectedContentDigest: input["expectedContentDigest"],
              title: input["title"],
              relativePath: input["relativePath"],
              overwrite: input["overwrite"],
              expectedFileDigest: input["expectedFileDigest"],
              expectedReviewRevision: input["expectedReviewRevision"],
              clientIntentID: input["clientIntentID"],
            },
            successStatus: 200,
            declaredStatuses: [400, 401, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
      review: (input: WorkArtifactReviewInput, requestOptions?: RequestOptions) =>
        request<WorkArtifactReviewOutput>(
          {
            method: "POST",
            path: `/session/${encodeURIComponent(input.sessionID)}/work-artifact/review`,
            query: { directory: input["directory"], workspace: input["workspace"] },
            body: {
              action: input["action"],
              messageID: input["messageID"],
              expectedCandidateDigest: input["expectedCandidateDigest"],
            },
            successStatus: 200,
            declaredStatuses: [400, 401, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
    },
    "work-preset": {
      list: (input?: WorkPresetListInput, requestOptions?: RequestOptions) =>
        request<WorkPresetListOutput>(
          {
            method: "GET",
            path: `/work-preset`,
            query: {
              directory: input?.["directory"],
              workspace: input?.["workspace"],
              category: input?.["category"],
              search: input?.["search"],
            },
            successStatus: 200,
            declaredStatuses: [400, 401, 404],
            empty: false,
          },
          requestOptions,
        ),
      content: (input?: WorkPresetContentInput, requestOptions?: RequestOptions) =>
        request<WorkPresetContentOutput>(
          {
            method: "GET",
            path: `/work-preset/content`,
            query: {
              directory: input?.["directory"],
              workspace: input?.["workspace"],
              id: input?.["id"],
              scope: input?.["scope"],
              path: input?.["path"],
            },
            successStatus: 200,
            declaredStatuses: [400, 401, 404],
            empty: false,
          },
          requestOptions,
        ),
      apply: (input: WorkPresetApplyInput, requestOptions?: RequestOptions) =>
        request<WorkPresetApplyOutput>(
          {
            method: "POST",
            path: `/work-preset/apply`,
            query: { directory: input["directory"], workspace: input["workspace"] },
            body: {
              scope: input["scope"],
              relativePath: input["relativePath"],
              candidate: input["candidate"],
              baseRevision: input["baseRevision"],
              overwrite: input["overwrite"],
            },
            successStatus: 200,
            declaredStatuses: [400, 401, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
      remove: (input: WorkPresetRemoveInput, requestOptions?: RequestOptions) =>
        request<WorkPresetRemoveOutput>(
          {
            method: "POST",
            path: `/work-preset/delete`,
            query: { directory: input["directory"], workspace: input["workspace"] },
            body: { scope: input["scope"], relativePath: input["relativePath"], baseRevision: input["baseRevision"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404, 409],
            empty: true,
          },
          requestOptions,
        ),
      preferences: (input: WorkPresetPreferencesInput, requestOptions?: RequestOptions) =>
        request<WorkPresetPreferencesOutput>(
          {
            method: "POST",
            path: `/work-preset/preferences`,
            query: { directory: input["directory"], workspace: input["workspace"] },
            body: { id: input["id"], scope: input["scope"], pinned: input["pinned"], enabled: input["enabled"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404],
            empty: false,
          },
          requestOptions,
        ),
    },
    "assistant-preset": {
      list: (input?: AssistantPresetListInput, requestOptions?: RequestOptions) =>
        request<AssistantPresetListOutput>(
          {
            method: "GET",
            path: `/assistant-preset`,
            query: { directory: input?.["directory"], workspace: input?.["workspace"], search: input?.["search"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404],
            empty: false,
          },
          requestOptions,
        ),
      content: (input?: AssistantPresetContentInput, requestOptions?: RequestOptions) =>
        request<AssistantPresetContentOutput>(
          {
            method: "GET",
            path: `/assistant-preset/content`,
            query: {
              directory: input?.["directory"],
              workspace: input?.["workspace"],
              id: input?.["id"],
              scope: input?.["scope"],
              path: input?.["path"],
            },
            successStatus: 200,
            declaredStatuses: [400, 401, 404],
            empty: false,
          },
          requestOptions,
        ),
      apply: (input: AssistantPresetApplyInput, requestOptions?: RequestOptions) =>
        request<AssistantPresetApplyOutput>(
          {
            method: "POST",
            path: `/assistant-preset/apply`,
            query: { directory: input["directory"], workspace: input["workspace"] },
            body: {
              scope: input["scope"],
              relativePath: input["relativePath"],
              candidate: input["candidate"],
              baseRevision: input["baseRevision"],
              overwrite: input["overwrite"],
            },
            successStatus: 200,
            declaredStatuses: [400, 401, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
      remove: (input: AssistantPresetRemoveInput, requestOptions?: RequestOptions) =>
        request<AssistantPresetRemoveOutput>(
          {
            method: "POST",
            path: `/assistant-preset/delete`,
            query: { directory: input["directory"], workspace: input["workspace"] },
            body: { scope: input["scope"], relativePath: input["relativePath"], baseRevision: input["baseRevision"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404, 409],
            empty: true,
          },
          requestOptions,
        ),
      preferences: (input: AssistantPresetPreferencesInput, requestOptions?: RequestOptions) =>
        request<AssistantPresetPreferencesOutput>(
          {
            method: "POST",
            path: `/assistant-preset/preferences`,
            query: { directory: input["directory"], workspace: input["workspace"] },
            body: { id: input["id"], scope: input["scope"], pinned: input["pinned"], enabled: input["enabled"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404],
            empty: false,
          },
          requestOptions,
        ),
    },
    controlPlane: {
      moveSession: (input: ControlPlaneMoveSessionInput, requestOptions?: RequestOptions) =>
        request<ControlPlaneMoveSessionOutput>(
          {
            method: "POST",
            path: `/experimental/control-plane/move-session`,
            body: {
              sessionID: input["sessionID"],
              destination: input["destination"],
              moveChanges: input["moveChanges"],
            },
            successStatus: 204,
            declaredStatuses: [400, 401, 404],
            empty: true,
          },
          requestOptions,
        ),
    },
    control: {
      auth: {
        set: (input: ControlAuthSetInput, requestOptions?: RequestOptions) =>
          request<ControlAuthSetOutput>(
            {
              method: "PUT",
              path: `/auth/${encodeURIComponent(input.providerID)}`,
              body: input["payload"],
              successStatus: 200,
              declaredStatuses: [400, 401],
              empty: false,
            },
            requestOptions,
          ),
        remove: (input: ControlAuthRemoveInput, requestOptions?: RequestOptions) =>
          request<ControlAuthRemoveOutput>(
            {
              method: "DELETE",
              path: `/auth/${encodeURIComponent(input.providerID)}`,
              successStatus: 200,
              declaredStatuses: [400, 401],
              empty: false,
            },
            requestOptions,
          ),
      },
      app: {
        log: (input: ControlAppLogInput, requestOptions?: RequestOptions) =>
          request<ControlAppLogOutput>(
            {
              method: "POST",
              path: `/log`,
              query: { directory: input["directory"], workspace: input["workspace"] },
              body: {
                service: input["service"],
                level: input["level"],
                message: input["message"],
                extra: input["extra"],
              },
              successStatus: 200,
              declaredStatuses: [400, 401],
              empty: false,
            },
            requestOptions,
          ),
      },
    },
    sync: {
      start: (input?: SyncStartInput, requestOptions?: RequestOptions) =>
        request<SyncStartOutput>(
          {
            method: "POST",
            path: `/sync/start`,
            query: { directory: input?.["directory"], workspace: input?.["workspace"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404],
            empty: false,
          },
          requestOptions,
        ),
      replay: (input: SyncReplayInput, requestOptions?: RequestOptions) =>
        request<SyncReplayOutput>(
          {
            method: "POST",
            path: `/sync/replay`,
            query: { workspace: input["workspace"] },
            body: { directory: input["directory"], events: input["events"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404],
            empty: false,
          },
          requestOptions,
        ),
      steal: (input: SyncStealInput, requestOptions?: RequestOptions) =>
        request<SyncStealOutput>(
          {
            method: "POST",
            path: `/sync/steal`,
            query: { directory: input["directory"], workspace: input["workspace"] },
            body: { sessionID: input["sessionID"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404],
            empty: false,
          },
          requestOptions,
        ),
      history: {
        list: (input: SyncHistoryListInput, requestOptions?: RequestOptions) =>
          request<SyncHistoryListOutput>(
            {
              method: "POST",
              path: `/sync/history`,
              query: { directory: input["directory"], workspace: input["workspace"] },
              body: input["payload"],
              successStatus: 200,
              declaredStatuses: [400, 401, 404],
              empty: false,
            },
            requestOptions,
          ),
      },
    },
    question: {
      list: (input?: QuestionListInput, requestOptions?: RequestOptions) =>
        request<QuestionListOutput>(
          {
            method: "GET",
            path: `/question`,
            query: { directory: input?.["directory"], workspace: input?.["workspace"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404],
            empty: false,
          },
          requestOptions,
        ),
      reply: (input: QuestionReplyInput, requestOptions?: RequestOptions) =>
        request<QuestionReplyOutput>(
          {
            method: "POST",
            path: `/question/${encodeURIComponent(input.requestID)}/reply`,
            query: { directory: input["directory"], workspace: input["workspace"] },
            body: { answers: input["answers"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404],
            empty: false,
          },
          requestOptions,
        ),
      reject: (input: QuestionRejectInput, requestOptions?: RequestOptions) =>
        request<QuestionRejectOutput>(
          {
            method: "POST",
            path: `/question/${encodeURIComponent(input.requestID)}/reject`,
            query: { directory: input["directory"], workspace: input["workspace"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404],
            empty: false,
          },
          requestOptions,
        ),
    },
    delegation: {
      result: (input: DelegationResultInput, requestOptions?: RequestOptions) =>
        request<DelegationResultOutput>(
          {
            method: "GET",
            path: `/delegation/${encodeURIComponent(input.delegationID)}/turn/${encodeURIComponent(input.turnID)}/participant/${encodeURIComponent(input.participantID)}/result`,
            query: {
              directory: input["directory"],
              workspace: input["workspace"],
              deliveryOrigin: input["deliveryOrigin"],
              senderParticipantID: input["senderParticipantID"],
              attempt: input["attempt"],
            },
            successStatus: 200,
            declaredStatuses: [400, 401, 404],
            empty: false,
          },
          requestOptions,
        ),
      list: (input?: DelegationListInput, requestOptions?: RequestOptions) =>
        request<DelegationListOutput>(
          {
            method: "GET",
            path: `/delegation`,
            query: {
              directory: input?.["directory"],
              workspace: input?.["workspace"],
              parentSessionID: input?.["parentSessionID"],
              includeArchived: input?.["includeArchived"],
            },
            successStatus: 200,
            declaredStatuses: [400, 401, 404],
            empty: false,
          },
          requestOptions,
        ),
      create: (input: DelegationCreateInput, requestOptions?: RequestOptions) =>
        request<DelegationCreateOutput>(
          {
            method: "POST",
            path: `/delegation`,
            query: { directory: input["directory"], workspace: input["workspace"] },
            body: { parentSessionID: input["parentSessionID"], title: input["title"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404],
            empty: false,
          },
          requestOptions,
        ),
      get: (input: DelegationGetInput, requestOptions?: RequestOptions) =>
        request<DelegationGetOutput>(
          {
            method: "GET",
            path: `/delegation/${encodeURIComponent(input.delegationID)}`,
            query: { directory: input["directory"], workspace: input["workspace"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404],
            empty: false,
          },
          requestOptions,
        ),
      addParticipant: (input: DelegationAddParticipantInput, requestOptions?: RequestOptions) =>
        request<DelegationAddParticipantOutput>(
          {
            method: "POST",
            path: `/delegation/${encodeURIComponent(input.delegationID)}/participant`,
            query: { directory: input["directory"], workspace: input["workspace"] },
            body: {
              provider: input["provider"],
              target: input["target"],
              role: input["role"],
              context: input["context"],
            },
            successStatus: 200,
            declaredStatuses: [400, 401, 404],
            empty: false,
          },
          requestOptions,
        ),
      listTurns: (input: DelegationListTurnsInput, requestOptions?: RequestOptions) =>
        request<DelegationListTurnsOutput>(
          {
            method: "GET",
            path: `/delegation/${encodeURIComponent(input.delegationID)}/turn`,
            query: { directory: input["directory"], workspace: input["workspace"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404],
            empty: false,
          },
          requestOptions,
        ),
      appendTurn: (input: DelegationAppendTurnInput, requestOptions?: RequestOptions) =>
        request<DelegationAppendTurnOutput>(
          {
            method: "POST",
            path: `/delegation/${encodeURIComponent(input.delegationID)}/turn`,
            query: { directory: input["directory"], workspace: input["workspace"] },
            body: {
              kind: input["kind"],
              prompt: input["prompt"],
              promptSummary: input["promptSummary"],
              evidenceDigest: input["evidenceDigest"],
              revisionDigest: input["revisionDigest"],
              participantIDs: input["participantIDs"],
              delivery: input["delivery"],
              deliveryOrigin: input["deliveryOrigin"],
              senderParticipantID: input["senderParticipantID"],
            },
            successStatus: 200,
            declaredStatuses: [400, 401, 404],
            empty: false,
          },
          requestOptions,
        ),
      retry: (input: DelegationRetryInput, requestOptions?: RequestOptions) =>
        request<DelegationRetryOutput>(
          {
            method: "POST",
            path: `/delegation/${encodeURIComponent(input.delegationID)}/turn/${encodeURIComponent(input.turnID)}/retry`,
            query: { directory: input["directory"], workspace: input["workspace"] },
            body: { participantID: input["participantID"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404],
            empty: false,
          },
          requestOptions,
        ),
      reconcile: (input: DelegationReconcileInput, requestOptions?: RequestOptions) =>
        request<DelegationReconcileOutput>(
          {
            method: "POST",
            path: `/delegation/${encodeURIComponent(input.delegationID)}/reconcile`,
            query: { directory: input["directory"], workspace: input["workspace"] },
            body: { participantID: input["participantID"], turnID: input["turnID"], decision: input["decision"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404],
            empty: false,
          },
          requestOptions,
        ),
      retractRejection: (input: DelegationRetractRejectionInput, requestOptions?: RequestOptions) =>
        request<DelegationRetractRejectionOutput>(
          {
            method: "POST",
            path: `/delegation/${encodeURIComponent(input.delegationID)}/review/retract-rejection`,
            query: { directory: input["directory"], workspace: input["workspace"] },
            body: { participantID: input["participantID"], reason: input["reason"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404],
            empty: false,
          },
          requestOptions,
        ),
      steer: (input: DelegationSteerInput, requestOptions?: RequestOptions) =>
        request<DelegationSteerOutput>(
          {
            method: "POST",
            path: `/delegation/${encodeURIComponent(input.delegationID)}/steer`,
            query: { directory: input["directory"], workspace: input["workspace"] },
            body: { turnID: input["turnID"], participantID: input["participantID"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404],
            empty: false,
          },
          requestOptions,
        ),
      interrupt: (input: DelegationInterruptInput, requestOptions?: RequestOptions) =>
        request<DelegationInterruptOutput>(
          {
            method: "POST",
            path: `/delegation/${encodeURIComponent(input.delegationID)}/interrupt`,
            query: { directory: input["directory"], workspace: input["workspace"] },
            body: { participantID: input["participantID"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404],
            empty: false,
          },
          requestOptions,
        ),
      complete: (input: DelegationCompleteInput, requestOptions?: RequestOptions) =>
        request<DelegationCompleteOutput>(
          {
            method: "POST",
            path: `/delegation/${encodeURIComponent(input.delegationID)}/complete`,
            query: { directory: input["directory"], workspace: input["workspace"] },
            body: { summary: input["summary"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404],
            empty: false,
          },
          requestOptions,
        ),
      close: (input: DelegationCloseInput, requestOptions?: RequestOptions) =>
        request<DelegationCloseOutput>(
          {
            method: "POST",
            path: `/delegation/${encodeURIComponent(input.delegationID)}/close`,
            query: { directory: input["directory"], workspace: input["workspace"] },
            body: { reason: input["reason"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404],
            empty: false,
          },
          requestOptions,
        ),
      archive: (input: DelegationArchiveInput, requestOptions?: RequestOptions) =>
        request<DelegationArchiveOutput>(
          {
            method: "POST",
            path: `/delegation/${encodeURIComponent(input.delegationID)}/archive`,
            query: { directory: input["directory"], workspace: input["workspace"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404],
            empty: false,
          },
          requestOptions,
        ),
      unarchive: (input: DelegationUnarchiveInput, requestOptions?: RequestOptions) =>
        request<DelegationUnarchiveOutput>(
          {
            method: "POST",
            path: `/delegation/${encodeURIComponent(input.delegationID)}/unarchive`,
            query: { directory: input["directory"], workspace: input["workspace"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404],
            empty: false,
          },
          requestOptions,
        ),
      fork: (input: DelegationForkInput, requestOptions?: RequestOptions) =>
        request<DelegationForkOutput>(
          {
            method: "POST",
            path: `/delegation/${encodeURIComponent(input.delegationID)}/fork`,
            query: { directory: input["directory"], workspace: input["workspace"] },
            body: { title: input["title"], reason: input["reason"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404],
            empty: false,
          },
          requestOptions,
        ),
      delete: (input: DelegationDeleteInput, requestOptions?: RequestOptions) =>
        request<DelegationDeleteOutput>(
          {
            method: "DELETE",
            path: `/delegation/${encodeURIComponent(input.delegationID)}`,
            query: { directory: input["directory"], workspace: input["workspace"], purge: input["purge"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 404],
            empty: true,
          },
          requestOptions,
        ),
    },
    projectCopyName: {
      experimental: {
        projectCopy: {
          generateName: (
            input: ProjectCopyNameExperimentalProjectCopyGenerateNameInput,
            requestOptions?: RequestOptions,
          ) =>
            request<ProjectCopyNameExperimentalProjectCopyGenerateNameOutput>(
              {
                method: "POST",
                path: `/experimental/project/${encodeURIComponent(input.projectID)}/copy/generate-name`,
                query: { directory: input["directory"], workspace: input["workspace"] },
                body: { context: input["context"] },
                successStatus: 200,
                declaredStatuses: [400, 401, 404],
                empty: false,
              },
              requestOptions,
            ),
        },
      },
    },
    "file-instance": {
      find: {
        text: (input: FileInstanceFindTextInput, requestOptions?: RequestOptions) =>
          request<FileInstanceFindTextOutput>(
            {
              method: "GET",
              path: `/find`,
              query: { directory: input["directory"], workspace: input["workspace"], pattern: input["pattern"] },
              successStatus: 200,
              declaredStatuses: [400, 401, 404],
              empty: false,
            },
            requestOptions,
          ),
        files: (input: FileInstanceFindFilesInput, requestOptions?: RequestOptions) =>
          request<FileInstanceFindFilesOutput>(
            {
              method: "GET",
              path: `/find/file`,
              query: {
                directory: input["directory"],
                workspace: input["workspace"],
                query: input["query"],
                dirs: input["dirs"],
                type: input["type"],
                limit: input["limit"],
              },
              successStatus: 200,
              declaredStatuses: [400, 401, 404],
              empty: false,
            },
            requestOptions,
          ),
        symbols: (input: FileInstanceFindSymbolsInput, requestOptions?: RequestOptions) =>
          request<FileInstanceFindSymbolsOutput>(
            {
              method: "GET",
              path: `/find/symbol`,
              query: { directory: input["directory"], workspace: input["workspace"], query: input["query"] },
              successStatus: 200,
              declaredStatuses: [400, 401, 404],
              empty: false,
            },
            requestOptions,
          ),
      },
      file: {
        list: (input: FileInstanceFileListInput, requestOptions?: RequestOptions) =>
          request<FileInstanceFileListOutput>(
            {
              method: "GET",
              path: `/file`,
              query: { directory: input["directory"], workspace: input["workspace"], path: input["path"] },
              successStatus: 200,
              declaredStatuses: [400, 401, 404],
              empty: false,
            },
            requestOptions,
          ),
        read: (input: FileInstanceFileReadInput, requestOptions?: RequestOptions) =>
          request<FileInstanceFileReadOutput>(
            {
              method: "GET",
              path: `/file/content`,
              query: { directory: input["directory"], workspace: input["workspace"], path: input["path"] },
              successStatus: 200,
              declaredStatuses: [400, 401, 404],
              empty: false,
            },
            requestOptions,
          ),
        status: (input?: FileInstanceFileStatusInput, requestOptions?: RequestOptions) =>
          request<FileInstanceFileStatusOutput>(
            {
              method: "GET",
              path: `/file/status`,
              query: { directory: input?.["directory"], workspace: input?.["workspace"] },
              successStatus: 200,
              declaredStatuses: [400, 401, 404],
              empty: false,
            },
            requestOptions,
          ),
      },
    },
    "pty-instance": {
      pty: {
        shells: (input?: PtyInstancePtyShellsInput, requestOptions?: RequestOptions) =>
          request<PtyInstancePtyShellsOutput>(
            {
              method: "GET",
              path: `/pty/shells`,
              query: { directory: input?.["directory"], workspace: input?.["workspace"] },
              successStatus: 200,
              declaredStatuses: [400, 401, 404],
              empty: false,
            },
            requestOptions,
          ),
        list: (input?: PtyInstancePtyListInput, requestOptions?: RequestOptions) =>
          request<PtyInstancePtyListOutput>(
            {
              method: "GET",
              path: `/pty`,
              query: { directory: input?.["directory"], workspace: input?.["workspace"] },
              successStatus: 200,
              declaredStatuses: [400, 401, 404],
              empty: false,
            },
            requestOptions,
          ),
        create: (input?: PtyInstancePtyCreateInput, requestOptions?: RequestOptions) =>
          request<PtyInstancePtyCreateOutput>(
            {
              method: "POST",
              path: `/pty`,
              query: { directory: input?.["directory"], workspace: input?.["workspace"] },
              body: {
                command: input?.["command"],
                args: input?.["args"],
                cwd: input?.["cwd"],
                title: input?.["title"],
                env: input?.["env"],
              },
              successStatus: 200,
              declaredStatuses: [400, 401, 403, 404],
              empty: false,
            },
            requestOptions,
          ),
        get: (input: PtyInstancePtyGetInput, requestOptions?: RequestOptions) =>
          request<PtyInstancePtyGetOutput>(
            {
              method: "GET",
              path: `/pty/${encodeURIComponent(input.ptyID)}`,
              query: { directory: input["directory"], workspace: input["workspace"] },
              successStatus: 200,
              declaredStatuses: [400, 401, 404],
              empty: false,
            },
            requestOptions,
          ),
        update: (input: PtyInstancePtyUpdateInput, requestOptions?: RequestOptions) =>
          request<PtyInstancePtyUpdateOutput>(
            {
              method: "PUT",
              path: `/pty/${encodeURIComponent(input.ptyID)}`,
              query: { directory: input["directory"], workspace: input["workspace"] },
              body: { title: input["title"], size: input["size"] },
              successStatus: 200,
              declaredStatuses: [400, 401, 403, 404],
              empty: false,
            },
            requestOptions,
          ),
        remove: (input: PtyInstancePtyRemoveInput, requestOptions?: RequestOptions) =>
          request<PtyInstancePtyRemoveOutput>(
            {
              method: "DELETE",
              path: `/pty/${encodeURIComponent(input.ptyID)}`,
              query: { directory: input["directory"], workspace: input["workspace"] },
              successStatus: 200,
              declaredStatuses: [400, 401, 404],
              empty: false,
            },
            requestOptions,
          ),
        connectToken: (input: PtyInstancePtyConnectTokenInput, requestOptions?: RequestOptions) =>
          request<PtyInstancePtyConnectTokenOutput>(
            {
              method: "POST",
              path: `/pty/${encodeURIComponent(input.ptyID)}/connect-token`,
              query: { directory: input["directory"], workspace: input["workspace"] },
              successStatus: 200,
              declaredStatuses: [400, 401, 403, 404],
              empty: false,
            },
            requestOptions,
          ),
      },
    },
    "project-instance": {
      project: {
        instance: {
          list: (input?: ProjectInstanceProjectInstanceListInput, requestOptions?: RequestOptions) =>
            request<ProjectInstanceProjectInstanceListOutput>(
              {
                method: "GET",
                path: `/project`,
                query: { directory: input?.["directory"], workspace: input?.["workspace"] },
                successStatus: 200,
                declaredStatuses: [400, 401, 404],
                empty: false,
              },
              requestOptions,
            ),
          current: (input?: ProjectInstanceProjectInstanceCurrentInput, requestOptions?: RequestOptions) =>
            request<ProjectInstanceProjectInstanceCurrentOutput>(
              {
                method: "GET",
                path: `/project/current`,
                query: { directory: input?.["directory"], workspace: input?.["workspace"] },
                successStatus: 200,
                declaredStatuses: [400, 401, 404],
                empty: false,
              },
              requestOptions,
            ),
          initGit: (input?: ProjectInstanceProjectInstanceInitGitInput, requestOptions?: RequestOptions) =>
            request<ProjectInstanceProjectInstanceInitGitOutput>(
              {
                method: "POST",
                path: `/project/git/init`,
                query: { directory: input?.["directory"], workspace: input?.["workspace"] },
                successStatus: 200,
                declaredStatuses: [400, 401, 404],
                empty: false,
              },
              requestOptions,
            ),
          update: (input: ProjectInstanceProjectInstanceUpdateInput, requestOptions?: RequestOptions) =>
            request<ProjectInstanceProjectInstanceUpdateOutput>(
              {
                method: "PATCH",
                path: `/project/${encodeURIComponent(input.projectID)}`,
                query: { directory: input["directory"], workspace: input["workspace"] },
                body: { name: input["name"], icon: input["icon"], commands: input["commands"] },
                successStatus: 200,
                declaredStatuses: [400, 401, 404],
                empty: false,
              },
              requestOptions,
            ),
          directories: (input: ProjectInstanceProjectInstanceDirectoriesInput, requestOptions?: RequestOptions) =>
            request<ProjectInstanceProjectInstanceDirectoriesOutput>(
              {
                method: "GET",
                path: `/project/${encodeURIComponent(input.projectID)}/directories`,
                query: { directory: input["directory"], workspace: input["workspace"] },
                successStatus: 200,
                declaredStatuses: [400, 401, 404],
                empty: false,
              },
              requestOptions,
            ),
        },
      },
    },
    "permission-instance": {
      permission: {
        list: (input?: PermissionInstancePermissionListInput, requestOptions?: RequestOptions) =>
          request<PermissionInstancePermissionListOutput>(
            {
              method: "GET",
              path: `/permission`,
              query: { directory: input?.["directory"], workspace: input?.["workspace"] },
              successStatus: 200,
              declaredStatuses: [400, 401, 404],
              empty: false,
            },
            requestOptions,
          ),
        reply: (input: PermissionInstancePermissionReplyInput, requestOptions?: RequestOptions) =>
          request<PermissionInstancePermissionReplyOutput>(
            {
              method: "POST",
              path: `/permission/${encodeURIComponent(input.requestID)}/reply`,
              query: { directory: input["directory"], workspace: input["workspace"] },
              body: { reply: input["reply"], message: input["message"] },
              successStatus: 200,
              declaredStatuses: [400, 401, 404],
              empty: false,
            },
            requestOptions,
          ),
      },
    },
    "mcp-instance": {
      mcp: {
        status: (input?: McpInstanceMcpStatusInput, requestOptions?: RequestOptions) =>
          request<McpInstanceMcpStatusOutput>(
            {
              method: "GET",
              path: `/mcp`,
              query: { directory: input?.["directory"], workspace: input?.["workspace"] },
              successStatus: 200,
              declaredStatuses: [400, 401, 404],
              empty: false,
            },
            requestOptions,
          ),
        add: (input: McpInstanceMcpAddInput, requestOptions?: RequestOptions) =>
          request<McpInstanceMcpAddOutput>(
            {
              method: "POST",
              path: `/mcp`,
              query: { directory: input["directory"], workspace: input["workspace"] },
              body: { name: input["name"], config: input["config"] },
              successStatus: 200,
              declaredStatuses: [400, 401, 404],
              empty: false,
            },
            requestOptions,
          ),
        auth: {
          start: (input: McpInstanceMcpAuthStartInput, requestOptions?: RequestOptions) =>
            request<McpInstanceMcpAuthStartOutput>(
              {
                method: "POST",
                path: `/mcp/${encodeURIComponent(input.name)}/auth`,
                query: { directory: input["directory"], workspace: input["workspace"] },
                successStatus: 200,
                declaredStatuses: [400, 401, 404],
                empty: false,
              },
              requestOptions,
            ),
          callback: (input: McpInstanceMcpAuthCallbackInput, requestOptions?: RequestOptions) =>
            request<McpInstanceMcpAuthCallbackOutput>(
              {
                method: "POST",
                path: `/mcp/${encodeURIComponent(input.name)}/auth/callback`,
                query: { directory: input["directory"], workspace: input["workspace"] },
                body: { code: input["code"] },
                successStatus: 200,
                declaredStatuses: [400, 401, 404],
                empty: false,
              },
              requestOptions,
            ),
          authenticate: (input: McpInstanceMcpAuthAuthenticateInput, requestOptions?: RequestOptions) =>
            request<McpInstanceMcpAuthAuthenticateOutput>(
              {
                method: "POST",
                path: `/mcp/${encodeURIComponent(input.name)}/auth/authenticate`,
                query: { directory: input["directory"], workspace: input["workspace"] },
                successStatus: 200,
                declaredStatuses: [400, 401, 404],
                empty: false,
              },
              requestOptions,
            ),
          remove: (input: McpInstanceMcpAuthRemoveInput, requestOptions?: RequestOptions) =>
            request<McpInstanceMcpAuthRemoveOutput>(
              {
                method: "DELETE",
                path: `/mcp/${encodeURIComponent(input.name)}/auth`,
                query: { directory: input["directory"], workspace: input["workspace"] },
                successStatus: 200,
                declaredStatuses: [400, 401, 404],
                empty: false,
              },
              requestOptions,
            ),
        },
        connect: (input: McpInstanceMcpConnectInput, requestOptions?: RequestOptions) =>
          request<McpInstanceMcpConnectOutput>(
            {
              method: "POST",
              path: `/mcp/${encodeURIComponent(input.name)}/connect`,
              query: { directory: input["directory"], workspace: input["workspace"] },
              successStatus: 200,
              declaredStatuses: [400, 401, 404],
              empty: false,
            },
            requestOptions,
          ),
        disconnect: (input: McpInstanceMcpDisconnectInput, requestOptions?: RequestOptions) =>
          request<McpInstanceMcpDisconnectOutput>(
            {
              method: "POST",
              path: `/mcp/${encodeURIComponent(input.name)}/disconnect`,
              query: { directory: input["directory"], workspace: input["workspace"] },
              successStatus: 200,
              declaredStatuses: [400, 401, 404],
              empty: false,
            },
            requestOptions,
          ),
      },
    },
    "config-instance": {
      config: {
        instance: {
          get: (input?: ConfigInstanceConfigInstanceGetInput, requestOptions?: RequestOptions) =>
            request<ConfigInstanceConfigInstanceGetOutput>(
              {
                method: "GET",
                path: `/config`,
                query: { directory: input?.["directory"], workspace: input?.["workspace"] },
                successStatus: 200,
                declaredStatuses: [400, 401, 404],
                empty: false,
              },
              requestOptions,
            ),
          update: (input?: ConfigInstanceConfigInstanceUpdateInput, requestOptions?: RequestOptions) =>
            request<ConfigInstanceConfigInstanceUpdateOutput>(
              {
                method: "PATCH",
                path: `/config`,
                query: { directory: input?.["directory"], workspace: input?.["workspace"] },
                body: {
                  $schema: input?.["$schema"],
                  shell: input?.["shell"],
                  logLevel: input?.["logLevel"],
                  server: input?.["server"],
                  command: input?.["command"],
                  skills: input?.["skills"],
                  references: input?.["references"],
                  reference: input?.["reference"],
                  watcher: input?.["watcher"],
                  snapshot: input?.["snapshot"],
                  plugin: input?.["plugin"],
                  share: input?.["share"],
                  autoshare: input?.["autoshare"],
                  autoupdate: input?.["autoupdate"],
                  disabled_providers: input?.["disabled_providers"],
                  enabled_providers: input?.["enabled_providers"],
                  model: input?.["model"],
                  small_model: input?.["small_model"],
                  default_agent: input?.["default_agent"],
                  username: input?.["username"],
                  mode: input?.["mode"],
                  agent: input?.["agent"],
                  provider: input?.["provider"],
                  mcp: input?.["mcp"],
                  cli_agents: input?.["cli_agents"],
                  formatter: input?.["formatter"],
                  lsp: input?.["lsp"],
                  instructions: input?.["instructions"],
                  layout: input?.["layout"],
                  permission: input?.["permission"],
                  tools: input?.["tools"],
                  attachment: input?.["attachment"],
                  enterprise: input?.["enterprise"],
                  tool_output: input?.["tool_output"],
                  compaction: input?.["compaction"],
                  experimental: input?.["experimental"],
                  subagent_attended_default: input?.["subagent_attended_default"],
                },
                successStatus: 200,
                declaredStatuses: [400, 401, 404],
                empty: false,
              },
              requestOptions,
            ),
          providers: (input?: ConfigInstanceConfigInstanceProvidersInput, requestOptions?: RequestOptions) =>
            request<ConfigInstanceConfigInstanceProvidersOutput>(
              {
                method: "GET",
                path: `/config/providers`,
                query: { directory: input?.["directory"], workspace: input?.["workspace"] },
                successStatus: 200,
                declaredStatuses: [400, 401, 404],
                empty: false,
              },
              requestOptions,
            ),
        },
      },
    },
    "workspace-instance": {
      experimental: {
        workspace: {
          adapter: {
            list: (input?: WorkspaceInstanceExperimentalWorkspaceAdapterListInput, requestOptions?: RequestOptions) =>
              request<WorkspaceInstanceExperimentalWorkspaceAdapterListOutput>(
                {
                  method: "GET",
                  path: `/experimental/workspace/adapter`,
                  query: { directory: input?.["directory"], workspace: input?.["workspace"] },
                  successStatus: 200,
                  declaredStatuses: [400, 401, 404],
                  empty: false,
                },
                requestOptions,
              ),
          },
          list: (input?: WorkspaceInstanceExperimentalWorkspaceListInput, requestOptions?: RequestOptions) =>
            request<WorkspaceInstanceExperimentalWorkspaceListOutput>(
              {
                method: "GET",
                path: `/experimental/workspace`,
                query: { directory: input?.["directory"], workspace: input?.["workspace"] },
                successStatus: 200,
                declaredStatuses: [400, 401, 404],
                empty: false,
              },
              requestOptions,
            ),
          create: (input: WorkspaceInstanceExperimentalWorkspaceCreateInput, requestOptions?: RequestOptions) =>
            request<WorkspaceInstanceExperimentalWorkspaceCreateOutput>(
              {
                method: "POST",
                path: `/experimental/workspace`,
                query: { directory: input["directory"], workspace: input["workspace"] },
                body: { id: input["id"], type: input["type"], branch: input["branch"], extra: input["extra"] },
                successStatus: 200,
                declaredStatuses: [400, 401, 404],
                empty: false,
              },
              requestOptions,
            ),
          syncList: (input?: WorkspaceInstanceExperimentalWorkspaceSyncListInput, requestOptions?: RequestOptions) =>
            request<WorkspaceInstanceExperimentalWorkspaceSyncListOutput>(
              {
                method: "POST",
                path: `/experimental/workspace/sync-list`,
                query: { directory: input?.["directory"], workspace: input?.["workspace"] },
                successStatus: 204,
                declaredStatuses: [400, 401, 404],
                empty: true,
              },
              requestOptions,
            ),
          status: (input?: WorkspaceInstanceExperimentalWorkspaceStatusInput, requestOptions?: RequestOptions) =>
            request<WorkspaceInstanceExperimentalWorkspaceStatusOutput>(
              {
                method: "GET",
                path: `/experimental/workspace/status`,
                query: { directory: input?.["directory"], workspace: input?.["workspace"] },
                successStatus: 200,
                declaredStatuses: [400, 401, 404],
                empty: false,
              },
              requestOptions,
            ),
          remove: (input: WorkspaceInstanceExperimentalWorkspaceRemoveInput, requestOptions?: RequestOptions) =>
            request<WorkspaceInstanceExperimentalWorkspaceRemoveOutput>(
              {
                method: "DELETE",
                path: `/experimental/workspace/${encodeURIComponent(input.id)}`,
                query: { directory: input["directory"], workspace: input["workspace"] },
                successStatus: 200,
                declaredStatuses: [400, 401, 404],
                empty: false,
              },
              requestOptions,
            ),
          warp: (input: WorkspaceInstanceExperimentalWorkspaceWarpInput, requestOptions?: RequestOptions) =>
            request<WorkspaceInstanceExperimentalWorkspaceWarpOutput>(
              {
                method: "POST",
                path: `/experimental/workspace/warp`,
                query: { directory: input["directory"], workspace: input["workspace"] },
                body: { id: input["id"], sessionID: input["sessionID"], copyChanges: input["copyChanges"] },
                successStatus: 204,
                declaredStatuses: [400, 401, 404],
                empty: true,
              },
              requestOptions,
            ),
        },
      },
    },
    "provider-instance": {
      provider: {
        instance: {
          list: (input?: ProviderInstanceProviderInstanceListInput, requestOptions?: RequestOptions) =>
            request<ProviderInstanceProviderInstanceListOutput>(
              {
                method: "GET",
                path: `/provider`,
                query: { directory: input?.["directory"], workspace: input?.["workspace"] },
                successStatus: 200,
                declaredStatuses: [400, 401, 404],
                empty: false,
              },
              requestOptions,
            ),
          auth: (input?: ProviderInstanceProviderInstanceAuthInput, requestOptions?: RequestOptions) =>
            request<ProviderInstanceProviderInstanceAuthOutput>(
              {
                method: "GET",
                path: `/provider/auth`,
                query: { directory: input?.["directory"], workspace: input?.["workspace"] },
                successStatus: 200,
                declaredStatuses: [400, 401, 404],
                empty: false,
              },
              requestOptions,
            ),
          oauth: {
            authorize: (input: ProviderInstanceProviderInstanceOauthAuthorizeInput, requestOptions?: RequestOptions) =>
              request<ProviderInstanceProviderInstanceOauthAuthorizeOutput>(
                {
                  method: "POST",
                  path: `/provider/${encodeURIComponent(input.providerID)}/oauth/authorize`,
                  query: { directory: input["directory"], workspace: input["workspace"] },
                  body: { method: input["method"], inputs: input["inputs"] },
                  successStatus: 200,
                  declaredStatuses: [400, 401, 404],
                  empty: false,
                },
                requestOptions,
              ),
            callback: (input: ProviderInstanceProviderInstanceOauthCallbackInput, requestOptions?: RequestOptions) =>
              request<ProviderInstanceProviderInstanceOauthCallbackOutput>(
                {
                  method: "POST",
                  path: `/provider/${encodeURIComponent(input.providerID)}/oauth/callback`,
                  query: { directory: input["directory"], workspace: input["workspace"] },
                  body: { method: input["method"], code: input["code"] },
                  successStatus: 200,
                  declaredStatuses: [400, 401, 404],
                  empty: false,
                },
                requestOptions,
              ),
          },
          discover: (input: ProviderInstanceProviderInstanceDiscoverInput, requestOptions?: RequestOptions) =>
            request<ProviderInstanceProviderInstanceDiscoverOutput>(
              {
                method: "POST",
                path: `/provider/discover`,
                query: { directory: input["directory"], workspace: input["workspace"] },
                body: { baseURL: input["baseURL"], api: input["api"], apiKey: input["apiKey"] },
                successStatus: 200,
                declaredStatuses: [400, 401, 404],
                empty: false,
              },
              requestOptions,
            ),
        },
      },
    },
    "instance-instance": {
      instance: {
        instance: {
          dispose: (input?: InstanceInstanceInstanceInstanceDisposeInput, requestOptions?: RequestOptions) =>
            request<InstanceInstanceInstanceInstanceDisposeOutput>(
              {
                method: "POST",
                path: `/instance/dispose`,
                query: { directory: input?.["directory"], workspace: input?.["workspace"] },
                successStatus: 200,
                declaredStatuses: [400, 401, 404],
                empty: false,
              },
              requestOptions,
            ),
        },
        path: {
          get: (input?: InstanceInstanceInstancePathGetInput, requestOptions?: RequestOptions) =>
            request<InstanceInstanceInstancePathGetOutput>(
              {
                method: "GET",
                path: `/path`,
                query: { directory: input?.["directory"], workspace: input?.["workspace"] },
                successStatus: 200,
                declaredStatuses: [400, 401, 404],
                empty: false,
              },
              requestOptions,
            ),
        },
        vcs: {
          get: (input?: InstanceInstanceInstanceVcsGetInput, requestOptions?: RequestOptions) =>
            request<InstanceInstanceInstanceVcsGetOutput>(
              {
                method: "GET",
                path: `/vcs`,
                query: { directory: input?.["directory"], workspace: input?.["workspace"] },
                successStatus: 200,
                declaredStatuses: [400, 401, 404],
                empty: false,
              },
              requestOptions,
            ),
          status: (input?: InstanceInstanceInstanceVcsStatusInput, requestOptions?: RequestOptions) =>
            request<InstanceInstanceInstanceVcsStatusOutput>(
              {
                method: "GET",
                path: `/vcs/status`,
                query: { directory: input?.["directory"], workspace: input?.["workspace"] },
                successStatus: 200,
                declaredStatuses: [400, 401, 404],
                empty: false,
              },
              requestOptions,
            ),
          diff: (input: InstanceInstanceInstanceVcsDiffInput, requestOptions?: RequestOptions) =>
            request<InstanceInstanceInstanceVcsDiffOutput>(
              {
                method: "GET",
                path: `/vcs/diff`,
                query: {
                  directory: input["directory"],
                  workspace: input["workspace"],
                  mode: input["mode"],
                  context: input["context"],
                },
                successStatus: 200,
                declaredStatuses: [400, 401, 404],
                empty: false,
              },
              requestOptions,
            ),
          diffRaw: (input: InstanceInstanceInstanceVcsDiffRawInput, requestOptions?: RequestOptions) =>
            request<InstanceInstanceInstanceVcsDiffRawOutput>(
              {
                method: "GET",
                path: `/vcs/diff/raw`,
                query: {
                  directory: input["directory"],
                  workspace: input["workspace"],
                  mode: input["mode"],
                  context: input["context"],
                },
                successStatus: 200,
                declaredStatuses: [400, 401, 404],
                empty: false,
              },
              requestOptions,
            ),
          apply: (input: InstanceInstanceInstanceVcsApplyInput, requestOptions?: RequestOptions) =>
            request<InstanceInstanceInstanceVcsApplyOutput>(
              {
                method: "POST",
                path: `/vcs/apply`,
                query: { directory: input["directory"], workspace: input["workspace"] },
                body: { patch: input["patch"] },
                successStatus: 200,
                declaredStatuses: [400, 401, 404],
                empty: false,
              },
              requestOptions,
            ),
          stage: (input: InstanceInstanceInstanceVcsStageInput, requestOptions?: RequestOptions) =>
            request<InstanceInstanceInstanceVcsStageOutput>(
              {
                method: "POST",
                path: `/vcs/stage`,
                query: { directory: input["directory"], workspace: input["workspace"] },
                body: { files: input["files"] },
                successStatus: 204,
                declaredStatuses: [400, 401, 404],
                empty: true,
              },
              requestOptions,
            ),
          unstage: (input: InstanceInstanceInstanceVcsUnstageInput, requestOptions?: RequestOptions) =>
            request<InstanceInstanceInstanceVcsUnstageOutput>(
              {
                method: "POST",
                path: `/vcs/unstage`,
                query: { directory: input["directory"], workspace: input["workspace"] },
                body: { files: input["files"] },
                successStatus: 204,
                declaredStatuses: [400, 401, 404],
                empty: true,
              },
              requestOptions,
            ),
          commit: (input: InstanceInstanceInstanceVcsCommitInput, requestOptions?: RequestOptions) =>
            request<InstanceInstanceInstanceVcsCommitOutput>(
              {
                method: "POST",
                path: `/vcs/commit`,
                query: { directory: input["directory"], workspace: input["workspace"] },
                body: { message: input["message"] },
                successStatus: 204,
                declaredStatuses: [400, 401, 404],
                empty: true,
              },
              requestOptions,
            ),
          log: (input?: InstanceInstanceInstanceVcsLogInput, requestOptions?: RequestOptions) =>
            request<InstanceInstanceInstanceVcsLogOutput>(
              {
                method: "GET",
                path: `/vcs/log`,
                query: { directory: input?.["directory"], workspace: input?.["workspace"] },
                successStatus: 200,
                declaredStatuses: [400, 401, 404],
                empty: false,
              },
              requestOptions,
            ),
        },
        command: {
          list: (input?: InstanceInstanceInstanceCommandListInput, requestOptions?: RequestOptions) =>
            request<InstanceInstanceInstanceCommandListOutput>(
              {
                method: "GET",
                path: `/command`,
                query: { directory: input?.["directory"], workspace: input?.["workspace"] },
                successStatus: 200,
                declaredStatuses: [400, 401, 404],
                empty: false,
              },
              requestOptions,
            ),
        },
        agent: {
          list: (input?: InstanceInstanceInstanceAgentListInput, requestOptions?: RequestOptions) =>
            request<InstanceInstanceInstanceAgentListOutput>(
              {
                method: "GET",
                path: `/agent`,
                query: { directory: input?.["directory"], workspace: input?.["workspace"] },
                successStatus: 200,
                declaredStatuses: [400, 401, 404],
                empty: false,
              },
              requestOptions,
            ),
        },
        skill: {
          list: (input?: InstanceInstanceInstanceSkillListInput, requestOptions?: RequestOptions) =>
            request<InstanceInstanceInstanceSkillListOutput>(
              {
                method: "GET",
                path: `/skill`,
                query: { directory: input?.["directory"], workspace: input?.["workspace"] },
                successStatus: 200,
                declaredStatuses: [400, 401, 404],
                empty: false,
              },
              requestOptions,
            ),
        },
        lsp: {
          status: (input?: InstanceInstanceInstanceLspStatusInput, requestOptions?: RequestOptions) =>
            request<InstanceInstanceInstanceLspStatusOutput>(
              {
                method: "GET",
                path: `/lsp`,
                query: { directory: input?.["directory"], workspace: input?.["workspace"] },
                successStatus: 200,
                declaredStatuses: [400, 401, 404],
                empty: false,
              },
              requestOptions,
            ),
        },
        formatter: {
          status: (input?: InstanceInstanceInstanceFormatterStatusInput, requestOptions?: RequestOptions) =>
            request<InstanceInstanceInstanceFormatterStatusOutput>(
              {
                method: "GET",
                path: `/formatter`,
                query: { directory: input?.["directory"], workspace: input?.["workspace"] },
                successStatus: 200,
                declaredStatuses: [400, 401, 404],
                empty: false,
              },
              requestOptions,
            ),
        },
      },
    },
    "session-instance": {
      session: {
        instance: {
          session: {
            list: (input?: SessionInstanceSessionInstanceSessionListInput, requestOptions?: RequestOptions) =>
              request<SessionInstanceSessionInstanceSessionListOutput>(
                {
                  method: "GET",
                  path: `/session`,
                  query: {
                    directory: input?.["directory"],
                    workspace: input?.["workspace"],
                    scope: input?.["scope"],
                    mode: input?.["mode"],
                    path: input?.["path"],
                    roots: input?.["roots"],
                    start: input?.["start"],
                    search: input?.["search"],
                    limit: input?.["limit"],
                  },
                  successStatus: 200,
                  declaredStatuses: [400, 401, 404],
                  empty: false,
                },
                requestOptions,
              ),
            status: (input?: SessionInstanceSessionInstanceSessionStatusInput, requestOptions?: RequestOptions) =>
              request<SessionInstanceSessionInstanceSessionStatusOutput>(
                {
                  method: "GET",
                  path: `/session/status`,
                  query: { directory: input?.["directory"], workspace: input?.["workspace"] },
                  successStatus: 200,
                  declaredStatuses: [400, 401, 404],
                  empty: false,
                },
                requestOptions,
              ),
            get: (input: SessionInstanceSessionInstanceSessionGetInput, requestOptions?: RequestOptions) =>
              request<SessionInstanceSessionInstanceSessionGetOutput>(
                {
                  method: "GET",
                  path: `/session/${encodeURIComponent(input.sessionID)}`,
                  query: { directory: input["directory"], workspace: input["workspace"] },
                  successStatus: 200,
                  declaredStatuses: [400, 401, 404],
                  empty: false,
                },
                requestOptions,
              ),
            children: (input: SessionInstanceSessionInstanceSessionChildrenInput, requestOptions?: RequestOptions) =>
              request<SessionInstanceSessionInstanceSessionChildrenOutput>(
                {
                  method: "GET",
                  path: `/session/${encodeURIComponent(input.sessionID)}/children`,
                  query: { directory: input["directory"], workspace: input["workspace"] },
                  successStatus: 200,
                  declaredStatuses: [400, 401, 404],
                  empty: false,
                },
                requestOptions,
              ),
            identity: (input: SessionInstanceSessionInstanceSessionIdentityInput, requestOptions?: RequestOptions) =>
              request<SessionInstanceSessionInstanceSessionIdentityOutput>(
                {
                  method: "GET",
                  path: `/session/${encodeURIComponent(input.sessionID)}/identity`,
                  query: { directory: input["directory"], workspace: input["workspace"] },
                  successStatus: 200,
                  declaredStatuses: [400, 401, 403, 404, 409],
                  empty: false,
                },
                requestOptions,
              ),
            todo: (input: SessionInstanceSessionInstanceSessionTodoInput, requestOptions?: RequestOptions) =>
              request<SessionInstanceSessionInstanceSessionTodoOutput>(
                {
                  method: "GET",
                  path: `/session/${encodeURIComponent(input.sessionID)}/todo`,
                  query: { directory: input["directory"], workspace: input["workspace"] },
                  successStatus: 200,
                  declaredStatuses: [400, 401, 404],
                  empty: false,
                },
                requestOptions,
              ),
            task: {
              update: (input: SessionInstanceSessionInstanceSessionTaskUpdateInput, requestOptions?: RequestOptions) =>
                request<SessionInstanceSessionInstanceSessionTaskUpdateOutput>(
                  {
                    method: "PATCH",
                    path: `/session/${encodeURIComponent(input.sessionID)}/task`,
                    query: { directory: input["directory"], workspace: input["workspace"] },
                    body: input["payload"],
                    successStatus: 200,
                    declaredStatuses: [400, 401, 404],
                    empty: false,
                  },
                  requestOptions,
                ),
              get: (input: SessionInstanceSessionInstanceSessionTaskGetInput, requestOptions?: RequestOptions) =>
                request<SessionInstanceSessionInstanceSessionTaskGetOutput>(
                  {
                    method: "GET",
                    path: `/session/${encodeURIComponent(input.sessionID)}/task`,
                    query: { directory: input["directory"], workspace: input["workspace"] },
                    successStatus: 200,
                    declaredStatuses: [400, 401, 404],
                    empty: false,
                  },
                  requestOptions,
                ),
              patch: (input: SessionInstanceSessionInstanceSessionTaskPatchInput, requestOptions?: RequestOptions) =>
                request<SessionInstanceSessionInstanceSessionTaskPatchOutput>(
                  {
                    method: "PATCH",
                    path: `/session/${encodeURIComponent(input.sessionID)}/task/${encodeURIComponent(input.taskID)}`,
                    query: { directory: input["directory"], workspace: input["workspace"] },
                    body: {
                      status: input["status"],
                      content: input["content"],
                      priority: input["priority"],
                      expectedRevision: input["expectedRevision"],
                    },
                    successStatus: 200,
                    declaredStatuses: [400, 401, 404],
                    empty: false,
                  },
                  requestOptions,
                ),
              create: (input: SessionInstanceSessionInstanceSessionTaskCreateInput, requestOptions?: RequestOptions) =>
                request<SessionInstanceSessionInstanceSessionTaskCreateOutput>(
                  {
                    method: "POST",
                    path: `/session/${encodeURIComponent(input.sessionID)}/task`,
                    query: { directory: input["directory"], workspace: input["workspace"] },
                    body: input["payload"],
                    successStatus: 200,
                    declaredStatuses: [400, 401, 404],
                    empty: false,
                  },
                  requestOptions,
                ),
              delete: (input: SessionInstanceSessionInstanceSessionTaskDeleteInput, requestOptions?: RequestOptions) =>
                request<SessionInstanceSessionInstanceSessionTaskDeleteOutput>(
                  {
                    method: "DELETE",
                    path: `/session/${encodeURIComponent(input.sessionID)}/task/${encodeURIComponent(input.taskID)}`,
                    query: { directory: input["directory"], workspace: input["workspace"] },
                    successStatus: 200,
                    declaredStatuses: [400, 401, 404],
                    empty: false,
                  },
                  requestOptions,
                ),
              reorder: (
                input: SessionInstanceSessionInstanceSessionTaskReorderInput,
                requestOptions?: RequestOptions,
              ) =>
                request<SessionInstanceSessionInstanceSessionTaskReorderOutput>(
                  {
                    method: "POST",
                    path: `/session/${encodeURIComponent(input.sessionID)}/task/reorder`,
                    query: { directory: input["directory"], workspace: input["workspace"] },
                    body: { ids: input["ids"], expectedRevision: input["expectedRevision"] },
                    successStatus: 200,
                    declaredStatuses: [400, 401, 404],
                    empty: false,
                  },
                  requestOptions,
                ),
              dispatch: (
                input: SessionInstanceSessionInstanceSessionTaskDispatchInput,
                requestOptions?: RequestOptions,
              ) =>
                request<SessionInstanceSessionInstanceSessionTaskDispatchOutput>(
                  {
                    method: "POST",
                    path: `/session/${encodeURIComponent(input.sessionID)}/task/dispatch`,
                    query: { directory: input["directory"], workspace: input["workspace"] },
                    body: input["payload"],
                    successStatus: 200,
                    declaredStatuses: [400, 401, 403, 404, 409],
                    empty: false,
                  },
                  requestOptions,
                ),
              operations: (
                input: SessionInstanceSessionInstanceSessionTaskOperationsInput,
                requestOptions?: RequestOptions,
              ) =>
                request<SessionInstanceSessionInstanceSessionTaskOperationsOutput>(
                  {
                    method: "GET",
                    path: `/session/${encodeURIComponent(input.sessionID)}/task/operations`,
                    query: { directory: input["directory"], workspace: input["workspace"], taskID: input["taskID"] },
                    successStatus: 200,
                    declaredStatuses: [400, 401, 404],
                    empty: false,
                  },
                  requestOptions,
                ),
              operation: (
                input: SessionInstanceSessionInstanceSessionTaskOperationInput,
                requestOptions?: RequestOptions,
              ) =>
                request<SessionInstanceSessionInstanceSessionTaskOperationOutput>(
                  {
                    method: "GET",
                    path: `/session/${encodeURIComponent(input.sessionID)}/task/operations/${encodeURIComponent(input.operationID)}`,
                    query: { directory: input["directory"], workspace: input["workspace"] },
                    successStatus: 200,
                    declaredStatuses: [400, 401, 404],
                    empty: false,
                  },
                  requestOptions,
                ),
              cancelOperation: (
                input: SessionInstanceSessionInstanceSessionTaskCancelOperationInput,
                requestOptions?: RequestOptions,
              ) =>
                request<SessionInstanceSessionInstanceSessionTaskCancelOperationOutput>(
                  {
                    method: "POST",
                    path: `/session/${encodeURIComponent(input.sessionID)}/task/operations/${encodeURIComponent(input.operationID)}/cancel`,
                    query: { directory: input["directory"], workspace: input["workspace"] },
                    successStatus: 200,
                    declaredStatuses: [400, 401, 404, 409],
                    empty: false,
                  },
                  requestOptions,
                ),
            },
            diff: (input: SessionInstanceSessionInstanceSessionDiffInput, requestOptions?: RequestOptions) =>
              request<SessionInstanceSessionInstanceSessionDiffOutput>(
                {
                  method: "GET",
                  path: `/session/${encodeURIComponent(input.sessionID)}/diff`,
                  query: {
                    directory: input["directory"],
                    workspace: input["workspace"],
                    messageID: input["messageID"],
                  },
                  successStatus: 200,
                  declaredStatuses: [400, 401, 404],
                  empty: false,
                },
                requestOptions,
              ),
            messages: (input: SessionInstanceSessionInstanceSessionMessagesInput, requestOptions?: RequestOptions) =>
              request<SessionInstanceSessionInstanceSessionMessagesOutput>(
                {
                  method: "GET",
                  path: `/session/${encodeURIComponent(input.sessionID)}/message`,
                  query: {
                    directory: input["directory"],
                    workspace: input["workspace"],
                    limit: input["limit"],
                    before: input["before"],
                  },
                  successStatus: 200,
                  declaredStatuses: [400, 401, 404],
                  empty: false,
                },
                requestOptions,
              ),
            message: (input: SessionInstanceSessionInstanceSessionMessageInput, requestOptions?: RequestOptions) =>
              request<SessionInstanceSessionInstanceSessionMessageOutput>(
                {
                  method: "GET",
                  path: `/session/${encodeURIComponent(input.sessionID)}/message/${encodeURIComponent(input.messageID)}`,
                  query: { directory: input["directory"], workspace: input["workspace"] },
                  successStatus: 200,
                  declaredStatuses: [400, 401, 404],
                  empty: false,
                },
                requestOptions,
              ),
            create: (input: SessionInstanceSessionInstanceSessionCreateInput, requestOptions?: RequestOptions) =>
              request<SessionInstanceSessionInstanceSessionCreateOutput>(
                {
                  method: "POST",
                  path: `/session`,
                  query: { directory: input["directory"], workspace: input["workspace"] },
                  body: input["payload"],
                  successStatus: 200,
                  declaredStatuses: [400, 401, 404],
                  empty: false,
                },
                requestOptions,
              ),
            delete: (input: SessionInstanceSessionInstanceSessionDeleteInput, requestOptions?: RequestOptions) =>
              request<SessionInstanceSessionInstanceSessionDeleteOutput>(
                {
                  method: "DELETE",
                  path: `/session/${encodeURIComponent(input.sessionID)}`,
                  query: { directory: input["directory"], workspace: input["workspace"] },
                  successStatus: 200,
                  declaredStatuses: [400, 401, 404],
                  empty: false,
                },
                requestOptions,
              ),
            update: (input: SessionInstanceSessionInstanceSessionUpdateInput, requestOptions?: RequestOptions) =>
              request<SessionInstanceSessionInstanceSessionUpdateOutput>(
                {
                  method: "PATCH",
                  path: `/session/${encodeURIComponent(input.sessionID)}`,
                  query: { directory: input["directory"], workspace: input["workspace"] },
                  body: {
                    title: input["title"],
                    metadata: input["metadata"],
                    permission: input["permission"],
                    permissionTier: input["permissionTier"],
                    time: input["time"],
                  },
                  successStatus: 200,
                  declaredStatuses: [400, 401, 404],
                  empty: false,
                },
                requestOptions,
              ),
            fork: (input: SessionInstanceSessionInstanceSessionForkInput, requestOptions?: RequestOptions) =>
              request<SessionInstanceSessionInstanceSessionForkOutput>(
                {
                  method: "POST",
                  path: `/session/${encodeURIComponent(input.sessionID)}/fork`,
                  query: { directory: input["directory"], workspace: input["workspace"] },
                  body: { messageID: input["messageID"] },
                  successStatus: 200,
                  declaredStatuses: [400, 401, 404],
                  empty: false,
                },
                requestOptions,
              ),
            abort: (input: SessionInstanceSessionInstanceSessionAbortInput, requestOptions?: RequestOptions) =>
              request<SessionInstanceSessionInstanceSessionAbortOutput>(
                {
                  method: "POST",
                  path: `/session/${encodeURIComponent(input.sessionID)}/abort`,
                  query: { directory: input["directory"], workspace: input["workspace"] },
                  successStatus: 200,
                  declaredStatuses: [400, 401, 404],
                  empty: false,
                },
                requestOptions,
              ),
            init: (input: SessionInstanceSessionInstanceSessionInitInput, requestOptions?: RequestOptions) =>
              request<SessionInstanceSessionInstanceSessionInitOutput>(
                {
                  method: "POST",
                  path: `/session/${encodeURIComponent(input.sessionID)}/init`,
                  query: { directory: input["directory"], workspace: input["workspace"] },
                  body: { modelID: input["modelID"], providerID: input["providerID"], messageID: input["messageID"] },
                  successStatus: 200,
                  declaredStatuses: [400, 401, 404],
                  empty: false,
                },
                requestOptions,
              ),
            share: (input: SessionInstanceSessionInstanceSessionShareInput, requestOptions?: RequestOptions) =>
              request<SessionInstanceSessionInstanceSessionShareOutput>(
                {
                  method: "POST",
                  path: `/session/${encodeURIComponent(input.sessionID)}/share`,
                  query: { directory: input["directory"], workspace: input["workspace"] },
                  successStatus: 200,
                  declaredStatuses: [400, 401, 404, 500],
                  empty: false,
                },
                requestOptions,
              ),
            unshare: (input: SessionInstanceSessionInstanceSessionUnshareInput, requestOptions?: RequestOptions) =>
              request<SessionInstanceSessionInstanceSessionUnshareOutput>(
                {
                  method: "DELETE",
                  path: `/session/${encodeURIComponent(input.sessionID)}/share`,
                  query: { directory: input["directory"], workspace: input["workspace"] },
                  successStatus: 200,
                  declaredStatuses: [400, 401, 404, 500],
                  empty: false,
                },
                requestOptions,
              ),
            summarize: (input: SessionInstanceSessionInstanceSessionSummarizeInput, requestOptions?: RequestOptions) =>
              request<SessionInstanceSessionInstanceSessionSummarizeOutput>(
                {
                  method: "POST",
                  path: `/session/${encodeURIComponent(input.sessionID)}/summarize`,
                  query: { directory: input["directory"], workspace: input["workspace"] },
                  body: { providerID: input["providerID"], modelID: input["modelID"], auto: input["auto"] },
                  successStatus: 200,
                  declaredStatuses: [400, 401, 404],
                  empty: false,
                },
                requestOptions,
              ),
            prompt: (input: SessionInstanceSessionInstanceSessionPromptInput, requestOptions?: RequestOptions) =>
              request<SessionInstanceSessionInstanceSessionPromptOutput>(
                {
                  method: "POST",
                  path: `/session/${encodeURIComponent(input.sessionID)}/message`,
                  query: { directory: input["directory"], workspace: input["workspace"] },
                  body: {
                    messageID: input["messageID"],
                    model: input["model"],
                    agent: input["agent"],
                    noReply: input["noReply"],
                    tools: input["tools"],
                    format: input["format"],
                    system: input["system"],
                    variant: input["variant"],
                    delegationOrigin: input["delegationOrigin"],
                    parts: input["parts"],
                  },
                  successStatus: 200,
                  declaredStatuses: [400, 401, 404],
                  empty: false,
                },
                requestOptions,
              ),
            prompt_async: (
              input: SessionInstanceSessionInstanceSessionPromptAsyncInput,
              requestOptions?: RequestOptions,
            ) =>
              request<SessionInstanceSessionInstanceSessionPromptAsyncOutput>(
                {
                  method: "POST",
                  path: `/session/${encodeURIComponent(input.sessionID)}/prompt_async`,
                  query: { directory: input["directory"], workspace: input["workspace"] },
                  body: {
                    messageID: input["messageID"],
                    model: input["model"],
                    agent: input["agent"],
                    noReply: input["noReply"],
                    tools: input["tools"],
                    format: input["format"],
                    system: input["system"],
                    variant: input["variant"],
                    delegationOrigin: input["delegationOrigin"],
                    parts: input["parts"],
                  },
                  successStatus: 204,
                  declaredStatuses: [400, 401, 404, 500],
                  empty: true,
                },
                requestOptions,
              ),
            command: (input: SessionInstanceSessionInstanceSessionCommandInput, requestOptions?: RequestOptions) =>
              request<SessionInstanceSessionInstanceSessionCommandOutput>(
                {
                  method: "POST",
                  path: `/session/${encodeURIComponent(input.sessionID)}/command`,
                  query: { directory: input["directory"], workspace: input["workspace"] },
                  body: {
                    messageID: input["messageID"],
                    agent: input["agent"],
                    model: input["model"],
                    arguments: input["arguments"],
                    command: input["command"],
                    variant: input["variant"],
                    parts: input["parts"],
                  },
                  successStatus: 200,
                  declaredStatuses: [400, 401, 404],
                  empty: false,
                },
                requestOptions,
              ),
            shell: (input: SessionInstanceSessionInstanceSessionShellInput, requestOptions?: RequestOptions) =>
              request<SessionInstanceSessionInstanceSessionShellOutput>(
                {
                  method: "POST",
                  path: `/session/${encodeURIComponent(input.sessionID)}/shell`,
                  query: { directory: input["directory"], workspace: input["workspace"] },
                  body: {
                    messageID: input["messageID"],
                    agent: input["agent"],
                    model: input["model"],
                    command: input["command"],
                  },
                  successStatus: 200,
                  declaredStatuses: [400, 401, 404, 409],
                  empty: false,
                },
                requestOptions,
              ),
            revert: (input: SessionInstanceSessionInstanceSessionRevertInput, requestOptions?: RequestOptions) =>
              request<SessionInstanceSessionInstanceSessionRevertOutput>(
                {
                  method: "POST",
                  path: `/session/${encodeURIComponent(input.sessionID)}/revert`,
                  query: { directory: input["directory"], workspace: input["workspace"] },
                  body: { messageID: input["messageID"], partID: input["partID"] },
                  successStatus: 200,
                  declaredStatuses: [400, 401, 404, 409],
                  empty: false,
                },
                requestOptions,
              ),
            unrevert: (input: SessionInstanceSessionInstanceSessionUnrevertInput, requestOptions?: RequestOptions) =>
              request<SessionInstanceSessionInstanceSessionUnrevertOutput>(
                {
                  method: "POST",
                  path: `/session/${encodeURIComponent(input.sessionID)}/unrevert`,
                  query: { directory: input["directory"], workspace: input["workspace"] },
                  successStatus: 200,
                  declaredStatuses: [400, 401, 404, 409],
                  empty: false,
                },
                requestOptions,
              ),
            deleteMessage: (
              input: SessionInstanceSessionInstanceSessionDeleteMessageInput,
              requestOptions?: RequestOptions,
            ) =>
              request<SessionInstanceSessionInstanceSessionDeleteMessageOutput>(
                {
                  method: "DELETE",
                  path: `/session/${encodeURIComponent(input.sessionID)}/message/${encodeURIComponent(input.messageID)}`,
                  query: { directory: input["directory"], workspace: input["workspace"] },
                  successStatus: 200,
                  declaredStatuses: [400, 401, 404, 409],
                  empty: false,
                },
                requestOptions,
              ),
            cacheDiagnostics: (
              input: SessionInstanceSessionInstanceSessionCacheDiagnosticsInput,
              requestOptions?: RequestOptions,
            ) =>
              request<SessionInstanceSessionInstanceSessionCacheDiagnosticsOutput>(
                {
                  method: "GET",
                  path: `/session/${encodeURIComponent(input.sessionID)}/cache-diagnostics`,
                  query: { directory: input["directory"], workspace: input["workspace"] },
                  successStatus: 200,
                  declaredStatuses: [400, 401, 404],
                  empty: false,
                },
                requestOptions,
              ),
            meta: (input: SessionInstanceSessionInstanceSessionMetaInput, requestOptions?: RequestOptions) =>
              request<SessionInstanceSessionInstanceSessionMetaOutput>(
                {
                  method: "GET",
                  path: `/session/${encodeURIComponent(input.sessionID)}/meta`,
                  query: { directory: input["directory"], workspace: input["workspace"] },
                  successStatus: 200,
                  declaredStatuses: [400, 401, 404],
                  empty: false,
                },
                requestOptions,
              ),
            projectMemory: {
              get: (
                input: SessionInstanceSessionInstanceSessionProjectMemoryGetInput,
                requestOptions?: RequestOptions,
              ) =>
                request<SessionInstanceSessionInstanceSessionProjectMemoryGetOutput>(
                  {
                    method: "GET",
                    path: `/session/${encodeURIComponent(input.sessionID)}/project-memory`,
                    query: {
                      directory: input["directory"],
                      workspace: input["workspace"],
                      category: input["category"],
                      keyword: input["keyword"],
                    },
                    successStatus: 200,
                    declaredStatuses: [400, 401, 404],
                    empty: false,
                  },
                  requestOptions,
                ),
              remove: (
                input: SessionInstanceSessionInstanceSessionProjectMemoryRemoveInput,
                requestOptions?: RequestOptions,
              ) =>
                request<SessionInstanceSessionInstanceSessionProjectMemoryRemoveOutput>(
                  {
                    method: "DELETE",
                    path: `/session/${encodeURIComponent(input.sessionID)}/project-memory/${encodeURIComponent(input.id)}`,
                    query: { directory: input["directory"], workspace: input["workspace"] },
                    successStatus: 200,
                    declaredStatuses: [400, 401, 404],
                    empty: true,
                  },
                  requestOptions,
                ),
            },
            toolSummary: (
              input: SessionInstanceSessionInstanceSessionToolSummaryInput,
              requestOptions?: RequestOptions,
            ) =>
              request<SessionInstanceSessionInstanceSessionToolSummaryOutput>(
                {
                  method: "GET",
                  path: `/session/${encodeURIComponent(input.sessionID)}/tool-summary`,
                  query: { directory: input["directory"], workspace: input["workspace"] },
                  successStatus: 200,
                  declaredStatuses: [400, 401, 404],
                  empty: false,
                },
                requestOptions,
              ),
            composition: (
              input: SessionInstanceSessionInstanceSessionCompositionInput,
              requestOptions?: RequestOptions,
            ) =>
              request<SessionInstanceSessionInstanceSessionCompositionOutput>(
                {
                  method: "GET",
                  path: `/session/${encodeURIComponent(input.sessionID)}/composition`,
                  query: { directory: input["directory"], workspace: input["workspace"] },
                  successStatus: 200,
                  declaredStatuses: [400, 401, 404],
                  empty: false,
                },
                requestOptions,
              ),
            workflow: {
              get: (input: SessionInstanceSessionInstanceSessionWorkflowGetInput, requestOptions?: RequestOptions) =>
                request<SessionInstanceSessionInstanceSessionWorkflowGetOutput>(
                  {
                    method: "GET",
                    path: `/session/${encodeURIComponent(input.sessionID)}/workflow`,
                    query: { directory: input["directory"], workspace: input["workspace"], runID: input["runID"] },
                    successStatus: 200,
                    declaredStatuses: [400, 401, 404],
                    empty: false,
                  },
                  requestOptions,
                ),
              run: (input: SessionInstanceSessionInstanceSessionWorkflowRunInput, requestOptions?: RequestOptions) =>
                request<SessionInstanceSessionInstanceSessionWorkflowRunOutput>(
                  {
                    method: "POST",
                    path: `/session/${encodeURIComponent(input.sessionID)}/workflow/run`,
                    query: { directory: input["directory"], workspace: input["workspace"] },
                    body: { requestID: input["requestID"], expectedSnapshotDigest: input["expectedSnapshotDigest"] },
                    successStatus: 202,
                    declaredStatuses: [400, 401, 404, 409],
                    empty: false,
                  },
                  requestOptions,
                ),
              cancelRun: (
                input: SessionInstanceSessionInstanceSessionWorkflowCancelRunInput,
                requestOptions?: RequestOptions,
              ) =>
                request<SessionInstanceSessionInstanceSessionWorkflowCancelRunOutput>(
                  {
                    method: "POST",
                    path: `/session/${encodeURIComponent(input.sessionID)}/workflow/${encodeURIComponent(input.runID)}/cancel`,
                    query: { directory: input["directory"], workspace: input["workspace"] },
                    body: { expectedRunRevision: input["expectedRunRevision"] },
                    successStatus: 200,
                    declaredStatuses: [400, 401, 404, 409],
                    empty: false,
                  },
                  requestOptions,
                ),
              cancelStep: (
                input: SessionInstanceSessionInstanceSessionWorkflowCancelStepInput,
                requestOptions?: RequestOptions,
              ) =>
                request<SessionInstanceSessionInstanceSessionWorkflowCancelStepOutput>(
                  {
                    method: "POST",
                    path: `/session/${encodeURIComponent(input.sessionID)}/workflow/${encodeURIComponent(input.runID)}/step/${encodeURIComponent(input.stepRunID)}/cancel`,
                    query: { directory: input["directory"], workspace: input["workspace"] },
                    body: {
                      expectedRunRevision: input["expectedRunRevision"],
                      expectedStepRevision: input["expectedStepRevision"],
                    },
                    successStatus: 200,
                    declaredStatuses: [400, 401, 404, 409],
                    empty: false,
                  },
                  requestOptions,
                ),
              retryStep: (
                input: SessionInstanceSessionInstanceSessionWorkflowRetryStepInput,
                requestOptions?: RequestOptions,
              ) =>
                request<SessionInstanceSessionInstanceSessionWorkflowRetryStepOutput>(
                  {
                    method: "POST",
                    path: `/session/${encodeURIComponent(input.sessionID)}/workflow/${encodeURIComponent(input.runID)}/step/${encodeURIComponent(input.stepRunID)}/retry`,
                    query: { directory: input["directory"], workspace: input["workspace"] },
                    body: {
                      requestID: input["requestID"],
                      expectedRunRevision: input["expectedRunRevision"],
                      expectedStepRevision: input["expectedStepRevision"],
                    },
                    successStatus: 202,
                    declaredStatuses: [400, 401, 404, 409],
                    empty: false,
                  },
                  requestOptions,
                ),
            },
          },
          permission: {
            respond: (input: SessionInstanceSessionInstancePermissionRespondInput, requestOptions?: RequestOptions) =>
              request<SessionInstanceSessionInstancePermissionRespondOutput>(
                {
                  method: "POST",
                  path: `/session/${encodeURIComponent(input.sessionID)}/permissions/${encodeURIComponent(input.permissionID)}`,
                  query: { directory: input["directory"], workspace: input["workspace"] },
                  body: { response: input["response"] },
                  successStatus: 200,
                  declaredStatuses: [400, 401, 404],
                  empty: false,
                },
                requestOptions,
              ),
            override: {
              get: (input: SessionInstanceSessionInstancePermissionOverrideGetInput, requestOptions?: RequestOptions) =>
                request<SessionInstanceSessionInstancePermissionOverrideGetOutput>(
                  {
                    method: "GET",
                    path: `/session/${encodeURIComponent(input.sessionID)}/permission-override`,
                    query: { directory: input["directory"], workspace: input["workspace"] },
                    successStatus: 200,
                    declaredStatuses: [400, 401, 404],
                    empty: false,
                  },
                  requestOptions,
                ),
              put: (input: SessionInstanceSessionInstancePermissionOverridePutInput, requestOptions?: RequestOptions) =>
                request<SessionInstanceSessionInstancePermissionOverridePutOutput>(
                  {
                    method: "PUT",
                    path: `/session/${encodeURIComponent(input.sessionID)}/permission-override`,
                    query: { directory: input["directory"], workspace: input["workspace"] },
                    body: { acknowledged: input["acknowledged"] },
                    successStatus: 200,
                    declaredStatuses: [400, 401, 404],
                    empty: false,
                  },
                  requestOptions,
                ),
              delete: (
                input: SessionInstanceSessionInstancePermissionOverrideDeleteInput,
                requestOptions?: RequestOptions,
              ) =>
                request<SessionInstanceSessionInstancePermissionOverrideDeleteOutput>(
                  {
                    method: "DELETE",
                    path: `/session/${encodeURIComponent(input.sessionID)}/permission-override`,
                    query: { directory: input["directory"], workspace: input["workspace"] },
                    successStatus: 200,
                    declaredStatuses: [400, 401, 404],
                    empty: false,
                  },
                  requestOptions,
                ),
            },
          },
          part: {
            delete: (input: SessionInstanceSessionInstancePartDeleteInput, requestOptions?: RequestOptions) =>
              request<SessionInstanceSessionInstancePartDeleteOutput>(
                {
                  method: "DELETE",
                  path: `/session/${encodeURIComponent(input.sessionID)}/message/${encodeURIComponent(input.messageID)}/part/${encodeURIComponent(input.partID)}`,
                  query: { directory: input["directory"], workspace: input["workspace"] },
                  successStatus: 200,
                  declaredStatuses: [400, 401, 404],
                  empty: false,
                },
                requestOptions,
              ),
            update: (input: SessionInstanceSessionInstancePartUpdateInput, requestOptions?: RequestOptions) =>
              request<SessionInstanceSessionInstancePartUpdateOutput>(
                {
                  method: "PATCH",
                  path: `/session/${encodeURIComponent(input.sessionID)}/message/${encodeURIComponent(input.messageID)}/part/${encodeURIComponent(input.partID)}`,
                  query: { directory: input["directory"], workspace: input["workspace"] },
                  body: input["payload"],
                  successStatus: 200,
                  declaredStatuses: [400, 401, 404],
                  empty: false,
                },
                requestOptions,
              ),
          },
        },
      },
    },
  }
}

function encodePath(value: string): string {
  return value.split("/").map(encodeURIComponent).join("/")
}

function appendQuery(params: URLSearchParams, key: string, value: unknown): void {
  if (value === undefined) return
  if (value === null) {
    params.append(key, "null")
    return
  }
  if (Array.isArray(value)) {
    for (const item of value) appendQuery(params, key, item)
    return
  }
  if (typeof value === "object") {
    for (const [child, item] of Object.entries(value)) appendQuery(params, `${key}[${child}]`, item)
    return
  }
  params.append(key, String(value))
}

async function json(response: Response): Promise<unknown> {
  if (!isContentType(response, "application/json") && !response.headers.get("content-type")?.includes("+json")) {
    try {
      await response.body?.cancel()
    } catch {}
    throw new ClientError("UnsupportedContentType", { detail: response.headers.get("content-type") })
  }
  let text: string
  try {
    text = await response.text()
  } catch (cause) {
    throw new ClientError("Transport", { cause })
  }
  if (text === "") throw new ClientError("MalformedResponse")
  try {
    return JSON.parse(text)
  } catch (cause) {
    throw new ClientError("MalformedResponse", { cause })
  }
}

type DeclaredErrorBody = {
  readonly _tag?: string
  readonly message?: string
  readonly data?: { readonly message?: string }
}

/** Throw declared error bodies as Errors. The body's fields stay on the error, so narrowing on `_tag` or `name` still works. */
function declared(body: DeclaredErrorBody) {
  const error = Object.assign(new Error(body.message ?? body.data?.message), body)
  if (body._tag) error.name = body._tag
  return error
}

function isContentType(response: Response, expected: string) {
  return response.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase() === expected
}
