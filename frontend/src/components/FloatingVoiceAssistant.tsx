import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { useAuth } from '../hooks/useAuthContext'
import { useLanguage } from '../hooks/useLanguageContext'
import { useVoiceMicMode } from '../hooks/useVoiceMicMode'
import { ApiRequestError } from '../services/apiClient'
import {
  recordFrontendExecutionLog,
  sendVoiceAssistantAudio,
  type VoiceAssistantResponse,
} from '../services/voiceApi'
import {
  dispatchVoiceUiAction,
  isSectionTargetedVoiceAction,
  isVoiceUiAction,
  queuePendingVoiceAction,
  scrollPageToTop,
} from '../utils/voiceActions'
import MaterialIcon from './MaterialIcon'

type VoiceAssistantStatus = 'idle' | 'listening' | 'processing'

interface FloatingVoiceAssistantProps {
  /** Extra Tailwind bottom/right positioning override (e.g. above mobile bottom nav). */
  positionClassName?: string
}

const PREFERRED_FEMALE_VOICE_PATTERNS = [
  'google uk english female',
  'google us english',
  'microsoft aria',
  'microsoft jenny',
  'microsoft zira',
  'samantha',
  'microsoft sonia',
  'microsoft libby',
  'microsoft natasha',
  'microsoft hazel',
  'microsoft susan',
  'karen',
  'moira',
  'tessa',
  'victoria',
  'fiona',
  'serena',
  'female',
]

const FEMALE_NAME_HINTS = [
  'female',
  'zira',
  'aria',
  'jenny',
  'samantha',
  'ava',
  'sonia',
  'libby',
  'natasha',
  'hazel',
  'susan',
  'catherine',
  'emma',
  'olivia',
  'joanna',
  'salli',
  'kendra',
  'kimberly',
  'amy',
  'karen',
  'moira',
  'tessa',
  'victoria',
]

const MALE_VOICE_EXCLUSIONS = [
  'male',
  'david',
  'mark',
  'george',
  'daniel',
  'guy',
  'ryan',
  'christopher',
  'eric',
  'steffan',
  'roger',
  'andrew',
  'brian',
  'liam',
  'sean',
  'arthur',
  'alex',
]

function isExcludedMaleVoice(nameLower: string): boolean {
  return MALE_VOICE_EXCLUSIONS.some((token) => {
    if (token === 'male') {
      return /\bmale\b/i.test(nameLower) && !/\bfemale\b/i.test(nameLower)
    }
    return nameLower.includes(token)
  })
}

function selectPreferredVoice(
  voices: SpeechSynthesisVoice[],
  language: string,
): SpeechSynthesisVoice | null {
  if (!voices.length) return null

  if (language === 'ur') {
    const urduFemale = voices.find(
      (v) =>
        v.lang.toLowerCase().startsWith('ur') &&
        !isExcludedMaleVoice(v.name.toLowerCase()),
    )
    if (urduFemale) return urduFemale
    const anyUrdu = voices.find((v) => v.lang.toLowerCase().startsWith('ur'))
    if (anyUrdu) return anyUrdu
  }

  const englishVoices = voices.filter((v) => v.lang.toLowerCase().startsWith('en'))
  const candidatePool = englishVoices.length > 0 ? englishVoices : voices

  // 1. Exact priority order for natural female English voices across Chrome/Edge/Windows/macOS/iOS/Android
  for (const pattern of PREFERRED_FEMALE_VOICE_PATTERNS) {
    const match = candidatePool.find((v) => {
      const lower = v.name.toLowerCase()
      return lower.includes(pattern) && !isExcludedMaleVoice(lower)
    })
    if (match) return match
  }

  // 2. Any English voice with a recognized female name hint
  const hintedFemale = candidatePool.find((v) => {
    const lower = v.name.toLowerCase()
    return (
      !isExcludedMaleVoice(lower) &&
      FEMALE_NAME_HINTS.some((hint) => lower.includes(hint))
    )
  })
  if (hintedFemale) return hintedFemale

  // 3. Any English voice that is not a known male voice (never defaults to David / Mark)
  const nonMaleEnglish = candidatePool.find(
    (v) => !isExcludedMaleVoice(v.name.toLowerCase()),
  )
  if (nonMaleEnglish) return nonMaleEnglish

  return candidatePool[0] ?? null
}

function selectSupportedMimeType(): string | undefined {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') {
    return undefined
  }
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/mp4',
    'audio/ogg;codecs=opus',
  ]
  for (const candidate of candidates) {
    try {
      if (MediaRecorder.isTypeSupported(candidate)) {
        return candidate
      }
    } catch {
      // Continue trying next candidate
    }
  }
  return undefined
}

export function FloatingVoiceAssistant({
  positionClassName = 'bottom-5 right-5',
}: FloatingVoiceAssistantProps) {
  const navigate = useNavigate()
  const location = useLocation()
  const { activeSite, session } = useAuth()
  const { language } = useLanguage()
  const { mode: micMode } = useVoiceMicMode()

  const [status, setStatus] = useState<VoiceAssistantStatus>('idle')
  const [replyText, setReplyText] = useState<string | null>(null)
  const [lastLatencyMs, setLastLatencyMs] = useState<number | null>(null)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)

  const mediaRecorderRef = useRef<MediaRecorder | null>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const chunksRef = useRef<Blob[]>([])
  const dismissTimerRef = useRef<number | null>(null)
  const actionTimerRef = useRef<number | null>(null)
  const scrollTimerRef = useRef<number | null>(null)
  const voicesRef = useRef<SpeechSynthesisVoice[]>([])
  const isHoldingRef = useRef(false)
  const isStartingRef = useRef(false)
  const micModeRef = useRef(micMode)
  micModeRef.current = micMode

  const refreshVoices = useCallback(() => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return
    try {
      const loaded = window.speechSynthesis.getVoices()
      if (loaded.length > 0) {
        voicesRef.current = loaded
      }
    } catch {
      // Ignore restricted speechSynthesis voice loading errors
    }
  }, [])

  useEffect(() => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return
    const synth = window.speechSynthesis
    refreshVoices()
    const handleVoicesChanged = () => {
      refreshVoices()
    }
    if (typeof synth.addEventListener === 'function') {
      synth.addEventListener('voiceschanged', handleVoicesChanged)
    } else {
      synth.onvoiceschanged = handleVoicesChanged
    }
    return () => {
      if (typeof synth.removeEventListener === 'function') {
        synth.removeEventListener('voiceschanged', handleVoicesChanged)
      } else if (synth.onvoiceschanged === handleVoicesChanged) {
        synth.onvoiceschanged = null
      }
    }
  }, [refreshVoices])

  const clearDismissTimer = useCallback(() => {
    if (dismissTimerRef.current !== null) {
      window.clearTimeout(dismissTimerRef.current)
      dismissTimerRef.current = null
    }
  }, [])

  const clearActionTimer = useCallback(() => {
    if (actionTimerRef.current !== null) {
      window.clearTimeout(actionTimerRef.current)
      actionTimerRef.current = null
    }
  }, [])

  const clearScrollTimer = useCallback(() => {
    if (scrollTimerRef.current !== null) {
      window.clearTimeout(scrollTimerRef.current)
      scrollTimerRef.current = null
    }
  }, [])

  const stopMediaTracks = useCallback(() => {
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop()
      }
      streamRef.current = null
    }
  }, [])

  /**
   * Synchronously unlock/prime mobile speechSynthesis (iOS Safari & Android Chrome)
   * inside the user's tap/press gesture so subsequent async replies play aloud.
   */
  const primeSpeechSynthesis = useCallback(() => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      return
    }
    try {
      const synth = window.speechSynthesis
      refreshVoices()
      synth.cancel()
      if (synth.paused) {
        synth.resume()
      }
      const silent = new SpeechSynthesisUtterance(' ')
      silent.volume = 0
      silent.rate = 10
      const preferredVoice = selectPreferredVoice(
        synth.getVoices().length > 0 ? synth.getVoices() : voicesRef.current,
        language,
      )
      if (preferredVoice) {
        silent.voice = preferredVoice
        silent.lang = preferredVoice.lang
      } else {
        silent.lang = language === 'ur' ? 'ur-PK' : 'en-US'
      }
      synth.speak(silent)
    } catch {
      // Gracefully ignore speech synthesis restrictions
    }
  }, [language, refreshVoices])

  const speakReply = useCallback(
    (text: string) => {
      if (typeof window === 'undefined' || !('speechSynthesis' in window) || !text.trim()) {
        return
      }
      try {
        const synth = window.speechSynthesis
        const availableVoices = synth.getVoices()
        if (availableVoices.length > 0) {
          voicesRef.current = availableVoices
        }
        const preferredVoice = selectPreferredVoice(voicesRef.current, language)

        synth.cancel()
        if (synth.paused) {
          synth.resume()
        }
        const utterance = new SpeechSynthesisUtterance(text)
        utterance.rate = 1.03
        utterance.pitch = 1.04
        if (preferredVoice) {
          utterance.voice = preferredVoice
          utterance.lang = preferredVoice.lang
        } else {
          utterance.lang = language === 'ur' ? 'ur-PK' : 'en-US'
        }
        synth.speak(utterance)
      } catch {
        // Gracefully ignore speech synthesis errors on restricted browsers
      }
    },
    [language],
  )

  const handleVoiceResponse = useCallback(
    (data: VoiceAssistantResponse) => {
      setReplyText(data.reply)
      setLastLatencyMs(data.latency_ms)
      setErrorMessage(null)

      const targetRoute = data.route || null
      const didNavigate = Boolean(targetRoute && targetRoute !== location.pathname)
      const actionParams = data.ui_action_params && Object.keys(data.ui_action_params).length > 0
        ? data.ui_action_params
        : undefined
      const targetsInPageSection = isSectionTargetedVoiceAction(data.ui_action)

      // Queue pending action BEFORE navigating so App.tsx route-change scroll knows if a section target is active.
      if (isVoiceUiAction(data.ui_action)) {
        queuePendingVoiceAction(data.ui_action, actionParams)
      }

      if (didNavigate && targetRoute) {
        void recordFrontendExecutionLog({
          event: 'voice_ui_navigate',
          route: targetRoute,
          details: `from=${location.pathname} action=${data.ui_action || 'NAVIGATE'} tools=${data.tool_calls.length}`,
          level: 'INFO',
        })
        navigate(targetRoute)
      }

      if ((didNavigate || data.ui_action === 'NAVIGATE') && !targetsInPageSection) {
        clearScrollTimer()
        scrollPageToTop()
        scrollTimerRef.current = window.setTimeout(() => {
          scrollTimerRef.current = null
          scrollPageToTop()
        }, 80)
      }

      if (isVoiceUiAction(data.ui_action)) {
        const uiAction = data.ui_action
        const effectiveRoute = targetRoute || location.pathname
        clearActionTimer()

        const fireAction = () => {
          dispatchVoiceUiAction(uiAction, actionParams)
          void recordFrontendExecutionLog({
            event: 'voice_ui_action_dispatched',
            route: effectiveRoute,
            details: `action=${uiAction} navigated=${didNavigate}${actionParams ? ` option=${actionParams.option ?? ''}` : ''}`,
            level: 'INFO',
          })
        }

        if (didNavigate) {
          actionTimerRef.current = window.setTimeout(() => {
            actionTimerRef.current = null
            fireAction()
          }, 180)
        } else {
          fireAction()
        }
      }

      void recordFrontendExecutionLog({
        event: 'voice_reply_received',
        route: targetRoute || location.pathname,
        details: `action=${data.ui_action || 'NONE'} latency_ms=${data.latency_ms} tool_calls=${data.tool_calls.length}`,
        level: 'INFO',
      })

      speakReply(data.reply)

      clearDismissTimer()
      dismissTimerRef.current = window.setTimeout(() => {
        setReplyText(null)
        setLastLatencyMs(null)
      }, 9000)
    },
    [clearActionTimer, clearDismissTimer, clearScrollTimer, location.pathname, navigate, speakReply],
  )

  const startRecording = useCallback(async () => {
    if (isStartingRef.current || mediaRecorderRef.current?.state === 'recording') {
      return
    }
    setErrorMessage(null)
    setReplyText(null)
    setLastLatencyMs(null)
    clearDismissTimer()

    if (typeof window !== 'undefined' && window.isSecureContext === false) {
      const msg =
        'Microphone requires a secure HTTPS connection on mobile browsers. Open AquaLoop over HTTPS and try again.'
      setErrorMessage(msg)
      void recordFrontendExecutionLog({
        event: 'voice_insecure_context',
        route: location.pathname,
        details: msg,
        level: 'WARNING',
      })
      return
    }

    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.getUserMedia !== 'function' ||
      typeof MediaRecorder === 'undefined'
    ) {
      const msg =
        'Voice recording (MediaRecorder) is not supported in this browser. Try Safari 14.3+ or Chrome.'
      setErrorMessage(msg)
      void recordFrontendExecutionLog({
        event: 'voice_unsupported_browser',
        route: location.pathname,
        details: msg,
        level: 'WARNING',
      })
      return
    }

    isStartingRef.current = true
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })

      // If user already released in Hold-to-Talk mode before permission/stream resolved, clean up immediately.
      if (micModeRef.current === 'hold' && !isHoldingRef.current) {
        for (const track of stream.getTracks()) {
          track.stop()
        }
        setStatus('idle')
        setErrorMessage('Hold the mic button while speaking, then release to send.')
        return
      }

      streamRef.current = stream
      chunksRef.current = []

      const preferredMime = selectSupportedMimeType()
      let recorder: MediaRecorder
      try {
        recorder = preferredMime
          ? new MediaRecorder(stream, { mimeType: preferredMime })
          : new MediaRecorder(stream)
      } catch {
        recorder = new MediaRecorder(stream)
      }

      recorder.ondataavailable = (event: BlobEvent) => {
        if (event.data && event.data.size > 0) {
          chunksRef.current.push(event.data)
        }
      }

      recorder.onerror = () => {
        stopMediaTracks()
        mediaRecorderRef.current = null
        setStatus('idle')
        const msg = 'Audio recording failed on this device. Please try again.'
        setErrorMessage(msg)
        void recordFrontendExecutionLog({
          event: 'voice_recorder_error',
          route: location.pathname,
          details: msg,
          level: 'ERROR',
        })
      }

      recorder.onstop = () => {
        stopMediaTracks()
        const recordedMime =
          recorder.mimeType || preferredMime || chunksRef.current[0]?.type || ''
        const audioBlob = recordedMime
          ? new Blob(chunksRef.current, { type: recordedMime })
          : new Blob(chunksRef.current)
        chunksRef.current = []
        mediaRecorderRef.current = null

        void recordFrontendExecutionLog({
          event: 'voice_capture_stopped',
          route: location.pathname,
          details: `bytes=${audioBlob.size} mime=${recordedMime || 'browser-default'} mode=${micModeRef.current}`,
          level: 'INFO',
        })

        if (audioBlob.size === 0) {
          setStatus('idle')
          setErrorMessage(
            micModeRef.current === 'hold'
              ? 'No audio captured. Press and hold slightly longer while speaking.'
              : 'No audio captured. Tap the mic, speak clearly, then tap again.',
          )
          return
        }

        setStatus('processing')
        void sendVoiceAssistantAudio({
          audioBlob,
          siteId: activeSite?.id ?? null,
          currentRoute: location.pathname,
          language,
          accessToken: session?.access_token ?? null,
        })
          .then((data) => {
            handleVoiceResponse(data)
          })
          .catch((err: unknown) => {
            const msg =
              err instanceof ApiRequestError
                ? err.message
                : err instanceof Error
                  ? err.message
                  : 'Unable to reach AquaLoop Voice Assistant.'
            setErrorMessage(msg)
            void recordFrontendExecutionLog({
              event: 'voice_request_failed',
              route: location.pathname,
              details: msg,
              level: 'ERROR',
            })
          })
          .finally(() => {
            setStatus('idle')
          })
      }

      mediaRecorderRef.current = recorder
      recorder.start()
      setStatus('listening')

      void recordFrontendExecutionLog({
        event: 'voice_capture_started',
        route: location.pathname,
        details: `mime=${recorder.mimeType || preferredMime || 'browser-default'} mode=${micModeRef.current}`,
        level: 'INFO',
      })
    } catch (err: unknown) {
      stopMediaTracks()
      setStatus('idle')
      const domName = err instanceof DOMException ? err.name : ''
      const msg =
        domName === 'NotAllowedError' ||
        domName === 'PermissionDeniedError' ||
        domName === 'SecurityError'
          ? 'Microphone permission denied. Allow mic access in your browser settings and try again.'
          : domName === 'NotFoundError' || domName === 'DevicesNotFoundError'
            ? 'No microphone device found on this phone or computer.'
            : domName === 'NotReadableError' || domName === 'TrackStartError'
              ? 'Microphone is in use by another app. Close other audio apps and try again.'
              : 'Could not access microphone. Check HTTPS and browser mic permissions.'
      setErrorMessage(msg)
      void recordFrontendExecutionLog({
        event: 'voice_permission_error',
        route: location.pathname,
        details: domName || msg,
        level: 'WARNING',
      })
    } finally {
      isStartingRef.current = false
    }
  }, [
    activeSite?.id,
    clearDismissTimer,
    handleVoiceResponse,
    language,
    location.pathname,
    session?.access_token,
    stopMediaTracks,
  ])

  const stopRecording = useCallback(() => {
    const recorder = mediaRecorderRef.current
    if (recorder && recorder.state !== 'inactive') {
      recorder.stop()
    } else {
      stopMediaTracks()
      setStatus('idle')
    }
  }, [stopMediaTracks])

  const handleToggleMic = useCallback(() => {
    if (micMode !== 'toggle' || status === 'processing') return
    primeSpeechSynthesis()
    if (status === 'listening') {
      stopRecording()
    } else {
      void startRecording()
    }
  }, [micMode, primeSpeechSynthesis, startRecording, status, stopRecording])

  const handlePointerDown = useCallback(
    (event: ReactPointerEvent<HTMLButtonElement>) => {
      if (micMode !== 'hold' || status === 'processing' || !event.isPrimary) return
      event.preventDefault()
      try {
        event.currentTarget.setPointerCapture(event.pointerId)
      } catch {
        // Pointer capture may not be supported on all mobile browsers
      }
      isHoldingRef.current = true
      primeSpeechSynthesis()
      void startRecording()
    },
    [micMode, primeSpeechSynthesis, startRecording, status],
  )

  const handlePointerRelease = useCallback(
    (event: ReactPointerEvent<HTMLButtonElement>) => {
      if (micMode !== 'hold' || !event.isPrimary) return
      if (!isHoldingRef.current) return
      isHoldingRef.current = false
      try {
        if (event.currentTarget.hasPointerCapture(event.pointerId)) {
          event.currentTarget.releasePointerCapture(event.pointerId)
        }
      } catch {
        // Ignore pointer capture release errors
      }
      primeSpeechSynthesis()
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        stopRecording()
      }
    },
    [micMode, primeSpeechSynthesis, stopRecording],
  )

  // If the user switches mic modes while not actively holding, reset hold flag cleanly.
  useEffect(() => {
    isHoldingRef.current = false
  }, [micMode])

  useEffect(() => {
    return () => {
      clearDismissTimer()
      clearActionTimer()
      clearScrollTimer()
      isHoldingRef.current = false
      try {
        if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
          mediaRecorderRef.current.stop()
        }
      } catch {
        // Ignore teardown errors
      }
      stopMediaTracks()
    }
  }, [clearActionTimer, clearDismissTimer, clearScrollTimer, stopMediaTracks])

  const isListening = status === 'listening'
  const isProcessing = status === 'processing'
  const isHoldMode = micMode === 'hold'

  return (
    <div
      className={`fixed ${positionClassName} z-40 flex flex-col items-end gap-2 pointer-events-none max-w-[calc(100vw-2rem)]`}
    >
      {/* Status / Reply / Error Pill */}
      {(isListening || isProcessing || replyText || errorMessage) && (
        <div
          role={errorMessage ? 'alert' : 'status'}
          aria-live="polite"
          className={`pointer-events-auto flex items-start gap-2 rounded-2xl border px-3.5 py-2 shadow-xl backdrop-blur-md text-xs max-w-[320px] sm:max-w-[360px] transition-all ${
            errorMessage
              ? 'border-status-rose/50 bg-shell-bg/95 text-status-rose'
              : isListening
                ? 'border-rose-400/60 bg-shell-bg/95 text-rose-100'
                : isProcessing
                  ? 'border-sky-400/50 bg-shell-bg/95 text-sky-100'
                  : 'border-indigo-400/45 bg-shell-bg/95 text-ink-primary'
          }`}
        >
          <span className="mt-0.5 shrink-0" aria-hidden="true">
            {isListening ? (
              <span className="relative flex h-2.5 w-2.5">
                <span className="absolute inline-flex h-full w-full rounded-full bg-rose-400 opacity-75 animate-ping" />
                <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-rose-400" />
              </span>
            ) : isProcessing ? (
              <MaterialIcon name="progress_activity" className="text-[16px] text-sky-300 animate-spin" />
            ) : errorMessage ? (
              <MaterialIcon name="error_outline" className="text-[16px] text-status-rose" />
            ) : (
              <MaterialIcon name="graphic_eq" className="text-[16px] text-status-cyan" />
            )}
          </span>

          <div className="min-w-0 flex-1 leading-relaxed">
            {isListening && (
              <p className="font-medium">
                {isHoldMode
                  ? 'Listening… release mic to send to Gemini AI.'
                  : 'Listening… tap mic again to send to Gemini AI.'}
              </p>
            )}
            {isProcessing && (
              <p className="font-medium">Processing voice command via Vertex AI…</p>
            )}
            {!isListening && !isProcessing && errorMessage && (
              <p className="font-medium break-words">{errorMessage}</p>
            )}
            {!isListening && !isProcessing && !errorMessage && replyText && (
              <div className="flex flex-col gap-0.5">
                <p className="font-normal text-ink-primary break-words">{replyText}</p>
                {lastLatencyMs !== null && (
                  <span className="text-[10px] text-ink-muted font-mono">
                    Gemini 3.1 Flash-Lite · {lastLatencyMs} ms
                  </span>
                )}
              </div>
            )}
          </div>

          {!isListening && !isProcessing && (
            <button
              type="button"
              onClick={() => {
                setErrorMessage(null)
                setReplyText(null)
                setLastLatencyMs(null)
                clearDismissTimer()
              }}
              aria-label="Dismiss voice assistant message"
              className="shrink-0 rounded-full p-0.5 text-ink-muted hover:text-ink-primary transition-colors cursor-pointer"
            >
              <MaterialIcon name="close" className="text-[14px]" />
            </button>
          )}
        </div>
      )}

      {/* Floating Microphone Button */}
      <button
        type="button"
        onClick={isHoldMode ? undefined : handleToggleMic}
        onPointerDown={isHoldMode ? handlePointerDown : undefined}
        onPointerUp={isHoldMode ? handlePointerRelease : undefined}
        onPointerCancel={isHoldMode ? handlePointerRelease : undefined}
        onContextMenu={(e) => e.preventDefault()}
        disabled={isProcessing}
        aria-pressed={isListening}
        aria-label={
          isListening
            ? isHoldMode
              ? 'Release to send voice command'
              : 'Stop recording and send voice command'
            : isProcessing
              ? 'Processing voice command'
              : isHoldMode
                ? 'Hold to speak to Gemini Voice Assistant'
                : 'Start Gemini Voice Assistant'
        }
        title={
          isListening
            ? isHoldMode
              ? 'Release to send'
              : 'Tap to stop & send'
            : isProcessing
              ? 'Processing…'
              : isHoldMode
                ? 'Press and hold to speak, release to send'
                : 'AquaLoop Gemini Voice Assistant (Tap to speak)'
        }
        className={`pointer-events-auto touch-none select-none relative flex h-13 w-13 sm:h-14 sm:w-14 items-center justify-center rounded-full border shadow-xl transition-all duration-200 focus:outline-none focus:ring-2 focus:ring-sky-300/70 ${
          isProcessing
            ? 'cursor-wait border-sky-400/50 bg-indigo-950/90 text-sky-200'
            : isListening
              ? 'cursor-pointer border-rose-300/80 bg-rose-600 text-white shadow-rose-500/35 scale-105'
              : 'cursor-pointer border-sky-300/45 bg-gradient-to-br from-nav-active via-hero-mid to-hero-end text-white hover:scale-105 hover:border-sky-200/75 shadow-indigo-950/60'
        }`}
      >
        {isListening && (
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 rounded-full border-2 border-rose-300/70 animate-ping"
          />
        )}
        <MaterialIcon
          name={isListening ? (isHoldMode ? 'graphic_eq' : 'stop') : isProcessing ? 'hourglass_top' : 'mic'}
          className="text-[24px]"
        />
      </button>
    </div>
  )
}
