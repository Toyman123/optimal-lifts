import { useState } from 'react'
import { ArrowUpRight } from '@phosphor-icons/react'
import { AppleFailed, askCoach } from './ai'
import { byDate, demoAnswer } from './coach-facts'
import { useAppleStatus } from './useAppleStatus'
import { PageHeader, Pressable } from './ui'
import type { Session } from './types'

type Message = { role: 'user' | 'coach'; text: string; unsupported?: string[] }

export function Coach({ sessions, demo }: { sessions: Session[]; demo?: boolean }) {
  const [question, setQuestion] = useState('')
  const [messages, setMessages] = useState<Message[]>([])
  const [asking, setAsking] = useState(false)
  const [error, setError] = useState('')
  const [offerGemini, setOfferGemini] = useState(false)
  const apple = useAppleStatus()
  const last = [...sessions].sort(byDate)[0]
  const lift = last?.exercises[0]?.exerciseName
  const starters = lift
    ? [
        `What should I lift next time on ${lift}?`,
        `What’s my best ${lift} set?`,
        `How did my last ${last.routineName} workout go?`,
      ]
    : []
  const ask = async (text: string, useGemini = false) => {
    if (!text || asking) return
    setMessages(current => [...current, { role: 'user', text }])
    setQuestion('')
    setError('')
    setOfferGemini(false)
    setAsking(true)
    try {
      // The demo has no account to ask with, so it shows the numbers the coach would be given.
      const answer = demo
        ? { text: demoAnswer(sessions, text), unsupported: [] }
        : await askCoach(text, sessions, useGemini)
      setMessages(current => [...current, { role: 'coach', ...answer }])
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'The coach is unavailable. Your workouts are unchanged.')
      setOfferGemini(caught instanceof AppleFailed && caught.canUseGemini)
      setQuestion(text)
      setMessages(current => current.slice(0, -1))
    } finally {
      setAsking(false)
    }
  }
  return (
    <div className="page coach-page">
      <PageHeader title="Coach" />
      <section className="coach-panel" aria-label="Workout coach">
        {!sessions.length ? (
          <p className="coach-context">Finish a workout first. Then ask what to lift next, or how a lift is going.</p>
        ) : (
          !messages.length && (
            <>
              <p className="coach-context">Answers come from your saved sets.</p>
              <div className="coach-starters">
                {starters.map(text => (
                  <Pressable key={text} className="secondary-button" onClick={() => void ask(text)}>
                    {text}
                  </Pressable>
                ))}
              </div>
            </>
          )
        )}
        <div className="coach-feed" role="log" aria-live="polite">
          {messages.map((message, index) => (
            <div key={index} className={`chat-bubble ${message.role}`}>
              {message.text}
              {Boolean(message.unsupported?.length) && (
                <small>Check this: {message.unsupported!.join(', ')} isn’t in your log.</small>
              )}
            </div>
          ))}
          {asking && (
            <div className="coach-thinking" role="status" aria-label="Coach is thinking">
              <i />
              <i />
              <i />
            </div>
          )}
        </div>
        {offerGemini && (
          <Pressable className="secondary-button" onClick={() => void ask(question.trim(), true)}>
            Send my last 30 workouts to Gemini instead
          </Pressable>
        )}
        {error && (
          <p className="coach-error" role="alert">
            {error}
          </p>
        )}
        <form
          className="coach-input"
          onSubmit={event => {
            event.preventDefault()
            void ask(question.trim())
          }}
        >
          <label htmlFor="coach-question" className="sr-only">
            Ask the coach
          </label>
          <textarea
            id="coach-question"
            rows={1}
            maxLength={1200}
            value={question}
            disabled={!sessions.length}
            onChange={event => setQuestion(event.target.value)}
            onKeyDown={event => {
              if (event.key === 'Enter' && !event.shiftKey) {
                event.preventDefault()
                void ask(question.trim())
              }
            }}
            placeholder="Ask about your training"
          />
          <Pressable type="submit" ariaLabel="Ask" disabled={!question.trim() || asking}>
            <ArrowUpRight size={22} />
          </Pressable>
        </form>
        <p className="reader-privacy">
          {demo
            ? 'Demo: these answers are worked out in code. AI writes them in the full app.'
            : apple === 'ready'
              ? 'Answered on your iPhone by Apple Intelligence.'
              : 'Your question and recent workouts are sent to Google Gemini.'}{' '}
          Not medical advice.
        </p>
      </section>
    </div>
  )
}
