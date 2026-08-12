import { cancelRun } from '../../api/client'
import { stopTtsPlayback } from '../../lib/ttsPlayback'
import { IconQuest } from '../icons/GamifiedIcons'
import { runHasActiveStep, useAppStore } from '../../state/store'
import { truncateText } from '../../utils/text'
import { ProcessStep } from './ProcessStep'

function ProcessEmptyState() {
  return (
    <div className="empty-state">
      <div className="empty-state-icon" aria-hidden="true">
        <IconQuest size={24} />
      </div>
      <p className="empty-state-title">No active quests</p>
      <p className="empty-state-text">Mission steps appear here while ADA works on your request.</p>
    </div>
  )
}

export function ProcessPanel() {
  const processRuns = useAppStore((s) => s.processRuns)
  const runAbortControllers = useAppStore((s) => s.runAbortControllers)
  const stopActiveProcessStep = useAppStore((s) => s.stopActiveProcessStep)
  const setIsSending = useAppStore((s) => s.setIsSending)
  const setAbortController = useAppStore((s) => s.setAbortController)
  const setStatus = useAppStore((s) => s.setStatus)
  const isSending = useAppStore((s) => s.isSending)
  const activeRunId = useAppStore((s) => s.activeRunId)

  const stopProcessRun = (runId: string) => {
    stopTtsPlayback()
    runAbortControllers.get(runId)?.abort()
    useAppStore.getState().clearRunAbortController(runId)
    void cancelRun(runId)
    stopActiveProcessStep(runId)
    if (runId === activeRunId && isSending) {
      setAbortController(null)
      setIsSending(false)
    }
    setStatus('Quest aborted.')
  }

  return (
    <aside className="side-panel process-panel glass-panel">
      <div className="panel-header">
        <div className="panel-title-row">
          <h2>Quest Log</h2>
          {processRuns.length > 0 && (
            <span className="panel-badge">{processRuns.length}</span>
          )}
        </div>
      </div>
      <div className="process-runs scroll-area">
        {processRuns.length === 0 && <ProcessEmptyState />}
        {processRuns.map((run) => (
          <div key={run.runId} className="process-run" data-run-id={run.runId}>
            <div className="process-run-header">
              <p className="process-run-prompt" title={run.prompt}>
                {truncateText(run.prompt)}
              </p>
              {runHasActiveStep(run.runId) && (
                <button
                  type="button"
                  className="process-run-stop"
                  title="Abort this quest"
                  aria-label="Abort quest"
                  onClick={() => stopProcessRun(run.runId)}
                >
                  Abort
                </button>
              )}
            </div>
            <ul className="process-steps">
              {run.steps.map((step) => (
                <ProcessStep
                  key={step.stepId}
                  stepId={step.stepId}
                  label={step.label}
                  status={step.status}
                  model={step.model}
                  detail={step.detail}
                />
              ))}
            </ul>
          </div>
        ))}
      </div>
    </aside>
  )
}
