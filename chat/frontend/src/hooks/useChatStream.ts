import { useCallback } from 'react'
import { consumeSseStream } from '../api/sse'
import { cancelRun } from '../api/client'
import {
  extractReasoningFromDelta,
  isAdaEvent,
  type AdaEvent,
} from '../types/events'
import { syncScoutDisplayName } from '../lib/syncScoutDisplayName'
import { buildMessages, useAppStore } from '../state/store'
import { appendTtsDelta, flushTtsTail } from '../utils/ttsText'
import { useTtsPlayback } from './useTtsPlayback'
import type { TtsSentenceQueue } from '../lib/ttsPlayback'

export function useChatStream() {
  const store = useAppStore()
  const { createQueue, stopPlayback } = useTtsPlayback()

  const handleAdaEvent = useCallback((json: AdaEvent): boolean => {
    if (json.ada_event === 'process_step') {
      store.updateProcessStep(json.run_id, json.step_id, {
        label: json.label,
        status: json.status,
        model: json.model,
        detail: json.detail,
      })
      return true
    }
    if (json.ada_event === 'run_cancelled') {
      store.stopActiveProcessStep(json.run_id)
      return true
    }
    if (json.ada_event === 'open_skill_app') {
      store.openSkillApp(json.skill_name)
      return true
    }
    if (json.ada_event === 'skill_data_changed') {
      store.bumpSkillDataRevision()
      return true
    }
    if (json.ada_event === 'persona_updated') {
      if (json.display_name) {
        store.setScoutDisplayName(json.display_name)
      } else {
        void syncScoutDisplayName()
      }
      if (json.tool === 'bootstrap_complete') {
        store.setPersonaBootstrapActive(false)
      }
      return true
    }
    return false
  }, [store])

  const handlePlanDraftStarted = useCallback(
    (json: AdaEvent & { ada_event: 'tool_plan_draft_started' }) => {
      store.ensureToolPlanDraft({
        runId: json.run_id,
        planId: json.plan_id,
        toolName: json.tool_name,
        kind: json.kind,
      })
    },
    [store],
  )

  const handlePlanThinkingDelta = useCallback(
    (json: AdaEvent & { ada_event: 'tool_plan_thinking_delta' }) => {
      const item =
        store.findToolPlanByPlanId(json.plan_id || '') ||
        store.findToolPlanByRun(json.run_id, true)
      if (!item) {
        store.ensureToolPlanDraft({ runId: json.run_id, planId: json.plan_id })
        const created = store.findToolPlanByRun(json.run_id, true)
        if (created) {
          store.updateToolPlanCard(created.id, {
            draftThinking: created.card.draftThinking + (json.delta || ''),
          })
        }
        return
      }
      store.updateToolPlanCard(item.id, {
        draftThinking: item.card.draftThinking + (json.delta || ''),
      })
    },
    [store],
  )

  const handlePlanContentDelta = useCallback(
    (json: AdaEvent & { ada_event: 'tool_plan_content_delta' }) => {
      let item =
        store.findToolPlanByPlanId(json.plan_id || '') ||
        store.findToolPlanByRun(json.run_id, true)
      if (!item) {
        store.ensureToolPlanDraft({ runId: json.run_id, planId: json.plan_id })
        item = store.findToolPlanByRun(json.run_id, true)!
        if (!item) return
      }
      store.updateToolPlanCard(item.id, {
        draftPlanText: item.card.draftPlanText + (json.delta || ''),
      })
    },
    [store],
  )

  const handlePlanPending = useCallback(
    (json: AdaEvent & { ada_event: 'tool_plan_pending' }, assistantId: string | null) => {
      const runId = json.run_id
      store.registerBuildSteps(runId)

      const item = store.findToolPlanByRun(runId, true)
      if (item) {
        store.updateToolPlanCard(item.id, {
          planId: json.plan_id,
          toolName: json.tool_name,
          kind: json.kind,
          planMarkdown: json.plan,
          mode: 'pending',
          draftThinking: item.card.draftThinking,
          draftPlanText: item.card.draftPlanText,
        })
        store.completePlanDraft(item.id)
        store.collapseOtherToolPlans(item.id)
      } else {
        const id = store.ensureToolPlanDraft({
          runId,
          planId: json.plan_id,
          toolName: json.tool_name,
          kind: json.kind,
        })
        store.updateToolPlanCard(id, {
          planMarkdown: json.plan,
          mode: 'pending',
        })
        store.completePlanDraft(id)
      }

      if (assistantId) store.removeFeedItem(assistantId)
    },
    [store],
  )

  const handleForgeBatchProposed = useCallback(
    (json: AdaEvent & { ada_event: 'forge_batch_proposed' }, assistantId: string | null) => {
      store.openForgeBatchProposal({
        batchId: json.batch_id,
        runId: json.run_id,
        summary: json.summary,
        tools: json.tools,
      })
      if (assistantId) store.removeFeedItem(assistantId)
      store.pushConversation({
        role: 'assistant',
        content: `[System] Multi-tool forge proposed: ${json.summary}`,
      })
      store.setStatus('')
    },
    [store],
  )

  const sendMessage = useCallback(
    async (content: string, options?: { bootstrapOpening?: boolean }) => {
      if (store.isSending) return

      const model = store.chatModel
      if (!model) {
        store.setStatus('Select or enter a model first.', true)
        return
      }

      const bootstrapOpening = options?.bootstrapOpening === true
      const trimmed = content.trim()
      if (!bootstrapOpening && !trimmed) return

      const controller = new AbortController()
      store.setAbortController(controller)

      const runLabel = bootstrapOpening ? 'Bootstrap ritual' : trimmed
      const runId = store.startProcessRun(runLabel, model)
      const runControllers = new Map(store.runAbortControllers)
      runControllers.set(runId, controller)
      useAppStore.setState({ runAbortControllers: runControllers })

      store.setIsSending(true)
      store.setStatus('')
      stopPlayback()
      if (!bootstrapOpening) {
        store.pushConversation({ role: 'user', content: trimmed })
        store.addUserMessage(trimmed)
      }

      const assistantId = store.addAssistantMessage()
      let planReceived = false
      let batchReceived = false
      let ttsBuffer = ''
      let ttsCursor = 0
      let ttsQueue: TtsSentenceQueue | null = null
      if (store.ttsEnabled) {
        ttsQueue = createQueue((ttsError) => {
          store.setStatus(`Voice playback failed: ${ttsError.message}`, true)
        })
      }

      try {
        await consumeSseStream({
          url: '/api/chat',
          body: {
            model,
            tool_creator_model: store.toolCreatorModel,
            reasoning_effort: store.thinkingEffort,
            gemini_google_search: store.geminiGoogleSearch,
            tts_enabled: store.ttsEnabled,
            messages: buildMessages(),
            run_id: runId,
            stream: true,
            bootstrap_opening: bootstrapOpening,
          },
          signal: controller.signal,
          onPayload: (json) => {
            if (isAdaEvent(json)) {
              if (handleAdaEvent(json)) return
              if (json.ada_event === 'chat_error') {
                throw new Error(json.detail || 'Chat failed.')
              }
              if (json.ada_event === 'tool_plan_draft_started') {
                stopPlayback()
                store.removeFeedItem(assistantId)
                handlePlanDraftStarted(json)
                return
              }
              if (json.ada_event === 'tool_plan_thinking_delta') {
                handlePlanThinkingDelta(json)
                return
              }
              if (json.ada_event === 'tool_plan_content_delta') {
                handlePlanContentDelta(json)
                return
              }
              if (json.ada_event === 'tool_plan_pending') {
                planReceived = true
                stopPlayback()
                handlePlanPending(json, assistantId)
                return
              }
              if (json.ada_event === 'forge_batch_proposed') {
                batchReceived = true
                stopPlayback()
                handleForgeBatchProposed(json, assistantId)
                return
              }
              if (json.ada_event === 'search_sources') {
                store.updateAssistantMessage(assistantId, {
                  searchSources: json.sources || [],
                })
                return
              }
            }

            const delta = 'choices' in json ? json.choices?.[0]?.delta : undefined
            if (!delta) return

            const reasoning = extractReasoningFromDelta(delta)
            const text = delta.content || ''
            const current = useAppStore
              .getState()
              .feed.find((f) => f.id === assistantId && f.type === 'assistant')

            if (!current || current.type !== 'assistant') return

            store.updateAssistantMessage(assistantId, {
              reasoningText: current.reasoningText + reasoning,
              content: current.content + text,
            })

            if (ttsQueue && text) {
              const chunk = appendTtsDelta(ttsBuffer, ttsCursor, text)
              ttsBuffer = chunk.buffer
              ttsCursor = chunk.cursor
              for (const sentence of chunk.sentences) {
                ttsQueue.enqueue(sentence)
              }
            }
          },
        })

        if (batchReceived) {
          store.setStatus('')
        } else if (planReceived) {
          store.pushConversation({
            role: 'assistant',
            content: '[System] A new skill blueprint awaits your approval.',
          })
          store.setStatus('')
        } else {
          const current = useAppStore
            .getState()
            .feed.find((f) => f.id === assistantId && f.type === 'assistant')
          if (current && current.type === 'assistant') {
            let finalContent = current.content
            if (!finalContent && !current.reasoningText) {
              finalContent = '(No response)'
            }
            store.updateAssistantMessage(assistantId, {
              content: finalContent,
              streaming: false,
            })
            if (finalContent) {
              store.pushConversation({ role: 'assistant', content: finalContent })
              if (finalContent !== '(No response)' && !bootstrapOpening) {
                store.grantXp('chat')
                if (ttsQueue) {
                  const tail = flushTtsTail(ttsBuffer, ttsCursor)
                  if (tail) {
                    ttsQueue.flush(tail)
                  }
                }
              }
            }
          }
          store.setStatus('')
        }
      } catch (error) {
        const err = error as Error
        if (store.activeRunId) {
          store.updateProcessStep(store.activeRunId, 'lite_model', {
            label: 'Request failed',
            status: 'error',
            detail: err.message,
          })
        }
        if (err.name === 'AbortError') {
          const current = useAppStore
            .getState()
            .feed.find((f) => f.id === assistantId && f.type === 'assistant')
          if (current && current.type === 'assistant' && (current.content || current.reasoningText)) {
            store.updateAssistantMessage(assistantId, { streaming: false })
            if (current.content) {
              store.pushConversation({ role: 'assistant', content: current.content })
            }
            store.setStatus('Response halted.')
          } else {
            store.removeFeedItem(assistantId)
            if (!bootstrapOpening) {
              store.popConversation()
            }
            store.setStatus('Response halted.')
          }
        } else {
          store.removeFeedItem(assistantId)
          if (!bootstrapOpening) {
            store.popConversation()
          }
          store.setStatus(`Chat failed: ${err.message}`, true)
        }
      } finally {
        store.clearRunAbortController(runId)
        store.setIsSending(false)
        store.setShowScrollBottom(false)
      }
    },
    [
      store,
      handleAdaEvent,
      handlePlanDraftStarted,
      handlePlanThinkingDelta,
      handlePlanContentDelta,
      handlePlanPending,
      handleForgeBatchProposed,
      createQueue,
      stopPlayback,
    ],
  )

  const sendBootstrapOpening = useCallback(async () => {
    await sendMessage('', { bootstrapOpening: true })
  }, [sendMessage])

  const stopGeneration = useCallback(() => {
    stopPlayback()
    const { activeRunId, abortController, runAbortControllers } = useAppStore.getState()
    if (activeRunId) {
      runAbortControllers.get(activeRunId)?.abort()
      runAbortControllers.delete(activeRunId)
      cancelRun(activeRunId)
      store.stopActiveProcessStep(activeRunId)
      if (store.isSending) {
        store.setIsSending(false)
        store.setAbortController(null)
      }
      store.setStatus('Quest aborted.')
      return
    }
    abortController?.abort()
  }, [store, stopPlayback])

  return { sendMessage, sendBootstrapOpening, stopGeneration }
}
