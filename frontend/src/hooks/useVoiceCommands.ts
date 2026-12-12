import { useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from './useAuthContext'
import { useLanguage } from './useLanguageContext'

interface SpeechRecognitionAlternativeLike {
  transcript: string
}

interface SpeechRecognitionResultLike {
  isFinal: boolean
  0: SpeechRecognitionAlternativeLike
}

interface SpeechRecognitionEventLike {
  results: ArrayLike<SpeechRecognitionResultLike>
}

interface SpeechRecognitionErrorEventLike {
  error: string
}

interface SpeechRecognitionLike {
  lang: string
  continuous: boolean
  interimResults: boolean
  onresult: ((event: SpeechRecognitionEventLike) => void) | null
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null
  onend: (() => void) | null
  start: () => void
  stop: () => void
  abort: () => void
}

type SpeechRecognitionCtor = new () => SpeechRecognitionLike

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor
    webkitSpeechRecognition?: SpeechRecognitionCtor
  }
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null
}

export interface VoiceCommandsState {
  isSupported: boolean
  isListening: boolean
  transcript: string
  matchedCommand: string | null
  error: string | null
  startListening: () => void
  stopListening: () => void
}

export function useVoiceCommands(): VoiceCommandsState {
  const navigate = useNavigate()
  const { sites, setActiveSiteId } = useAuth()
  const { language } = useLanguage()

  const isSupported = getSpeechRecognitionCtor() !== null
  const [isListening, setIsListening] = useState(false)
  const [transcript, setTranscript] = useState('')
  const [matchedCommand, setMatchedCommand] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null)

  const handleUtterance = useCallback(
    (rawText: string) => {
      const text = rawText.trim().toLowerCase()
      if (!text) return

      // Reports date filters
      if (text.includes('today') || text.includes('آج')) {
        setMatchedCommand('Reports: Today')
        navigate('/reports?range=today')
        return
      }
      if (text.includes('7 days') || text.includes('seven days') || text.includes('7 دن') || text.includes('سات دن')) {
        setMatchedCommand('Reports: Last 7 days')
        navigate('/reports?range=7d')
        return
      }
      if (text.includes('30 days') || text.includes('thirty days') || text.includes('30 دن') || text.includes('تیس دن')) {
        setMatchedCommand('Reports: Last 30 days')
        navigate('/reports?range=30d')
        return
      }

      // Site switching (dynamic from active sites)
      if (text.includes('digital twin') || text.includes('ڈیجیٹل ٹوئن')) {
        const dt = sites.find((s) => s.name.toLowerCase().includes('digital twin'))
        if (dt) {
          setActiveSiteId(dt.id)
          setMatchedCommand(`Site: ${dt.name}`)
          return
        }
      }
      if (text.includes('physical prototype') || text.includes('فزیکل پروٹوٹائپ')) {
        const pp = sites.find((s) => s.name.toLowerCase().includes('physical prototype'))
        if (pp) {
          setActiveSiteId(pp.id)
          setMatchedCommand(`Site: ${pp.name}`)
          return
        }
      }

      // Navigation
      const navMap: [string[], string, string][] = [
        [['how it works', 'guide', 'کیسے کام'], '/how-it-works', 'How It Works'],
        [['impact', 'meter', 'اثرات'], '/impact-meter', 'Impact Meter'],
        [['dashboard', 'overview', 'ڈیش بورڈ', 'جائزہ'], '/', 'Overview'],
        [['incident', 'واقعات', 'مسائل'], '/incidents', 'Incidents'],
        [['report', 'رپورٹ', 'رپورٹس'], '/reports', 'Reports'],
        [['water network', 'network', 'پانی کا نیٹ ورک', 'نیٹ ورک'], '/water-network', 'Water Network'],
        [['supply', 'tanker', 'سپلائی', 'ٹینکر'], '/supply', 'Supply & Tankers'],
        [['ai operation', 'ai', 'اے آئی'], '/ai-operations', 'AI Operations'],
        [['circular', 'recovery', 'ریکوری'], '/circular-recovery', 'Circular Recovery'],
        [['setting', 'ترتیبات'], '/settings', 'Settings'],
      ]

      for (const [keywords, path, label] of navMap) {
        if (keywords.some((kw) => text.includes(kw))) {
          setMatchedCommand(`Navigate: ${label}`)
          navigate(path)
          return
        }
      }

      setMatchedCommand(null)
      setError(
        language === 'ur'
          ? 'کمانڈ سمجھ نہیں آئی۔ براہ کرم نیویگیشن، سائٹ یا رپورٹ کا نام بولیں۔'
          : 'Unrecognized command. Try "Open incidents", "Open reports", or "Switch to Digital Twin".',
      )
    },
    [language, navigate, setActiveSiteId, sites],
  )

  const stopListening = useCallback(() => {
    try {
      recognitionRef.current?.stop()
    } catch {
      // Ignore stop errors
    }
    setIsListening(false)
  }, [])

  const startListening = useCallback(() => {
    const Ctor = getSpeechRecognitionCtor()
    if (!Ctor) {
      setError(
        language === 'ur'
          ? 'اس براؤزر میں وائس کمانڈز دستیاب نہیں ہیں۔'
          : 'Voice commands are not supported in this browser.',
      )
      return
    }

    setError(null)
    setMatchedCommand(null)
    setTranscript('')

    const recognition = new Ctor()
    recognition.lang = language === 'ur' ? 'ur-PK' : 'en-US'
    recognition.continuous = false
    recognition.interimResults = true

    recognition.onresult = (event) => {
      const result = event.results[0]
      if (!result) return
      const text = result[0]?.transcript ?? ''
      setTranscript(text)
      if (result.isFinal) {
        handleUtterance(text)
        setIsListening(false)
      }
    }

    recognition.onerror = (event) => {
      setIsListening(false)
      if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
        setError(
          language === 'ur'
            ? 'مائیکروفون کی اجازت مسترد کر دی گئی ہے۔'
            : 'Microphone permission denied.',
        )
      } else {
        setError(`Voice error: ${event.error}`)
      }
    }

    recognition.onend = () => {
      setIsListening(false)
    }

    recognitionRef.current = recognition
    try {
      recognition.start()
      setIsListening(true)
    } catch {
      setIsListening(false)
      setError('Could not start voice recognition.')
    }
  }, [handleUtterance, language])

  useEffect(() => {
    return () => {
      try {
        recognitionRef.current?.abort()
      } catch {
        // Ignore cleanup errors
      }
    }
  }, [])

  return {
    isSupported,
    isListening,
    transcript,
    matchedCommand,
    error,
    startListening,
    stopListening,
  }
}
