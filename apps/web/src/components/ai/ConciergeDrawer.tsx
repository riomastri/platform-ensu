import { useEffect, useMemo, useRef, useState } from 'react'
import { useChat, fetchServerSentEvents } from '@tanstack/ai-react'
import { Button, Input } from '@encounter/ui'
import type { Locale } from '@encounter/shared'
import {
  AlertCircle,
  Bot,
  Loader2,
  Send,
  Sparkles,
  Wrench,
  X,
} from 'lucide-react'

import { ApprovalInterruptCard } from './ApprovalInterruptCard'

const QUICK_PROMPTS: Record<Locale, string[]> = {
  id: [
    'Rekomendasi wisata Sumatra Barat 3 hari',
    'Aturan ferry Mentawai H-1',
    'Estimasi biaya trip Bukittinggi dalam IDR',
  ],
  en: [
    '3-day West Sumatra itinerary',
    'Mentawai H-1 ferry cutoff rules',
    'Bukittinggi trip budget in IDR',
  ],
}

export function ConciergeDrawer({
  locale,
  contextHint,
}: {
  locale: Locale
  contextHint?: string
}) {
  const [open, setOpen] = useState(false)
  const [input, setInput] = useState('')
  const scrollRef = useRef<HTMLDivElement>(null)
  const threadId = useMemo(
    () =>
      typeof crypto !== 'undefined' && 'randomUUID' in crypto
        ? crypto.randomUUID()
        : `thread-${Date.now()}`,
    [],
  )

  const { messages, sendMessage, isLoading, resolveInterrupts, error } =
    useChat({
      connection: fetchServerSentEvents('/api/concierge'),
      threadId,
      forwardedProps: { locale, contextHint },
    })

  useEffect(() => {
    if (open && scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight
    }
  }, [open, messages, isLoading])

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    const trimmed = input.trim()
    if (!trimmed || isLoading) return
    setInput('')
    await sendMessage(trimmed)
  }

  const handleQuickPrompt = async (prompt: string) => {
    if (isLoading) return
    await sendMessage(prompt)
  }

  return (
    <>
      <div className="fixed right-5 bottom-5 z-40">
        <Button
          size="lg"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          aria-label={
            locale === 'id' ? 'Buka AI Concierge' : 'Open AI Concierge'
          }
          className="h-12 rounded-full px-5 shadow-lg transition-transform hover:scale-[1.02] active:scale-[0.98]"
        >
          {open ? (
            <X className="mr-2 size-4" />
          ) : (
            <Sparkles className="mr-2 size-4" />
          )}
          <span className="font-medium">
            {locale === 'id' ? 'AI Concierge' : 'AI Concierge'}
          </span>
          <span className="ml-2 inline-block size-2 rounded-full bg-emerald-400" />
        </Button>
      </div>

      {open ? (
        <aside
          aria-label="Sumatra AI Concierge"
          className="fixed right-4 bottom-20 z-50 flex h-[min(76vh,560px)] w-[min(94vw,430px)] flex-col overflow-hidden rounded-2xl border bg-background shadow-2xl"
        >
          {/* Header */}
          <header className="flex items-center justify-between border-b bg-muted/40 px-4 py-3">
            <div className="flex items-center gap-2.5">
              <div className="flex size-8 items-center justify-center rounded-full bg-primary/10 text-primary">
                <Bot className="size-4" />
              </div>
              <div>
                <h2 className="text-sm font-semibold leading-none">
                  {locale === 'id'
                    ? 'AI Concierge Sumatra'
                    : 'Sumatra AI Concierge'}
                </h2>
                <p className="mt-1 text-[11px] text-muted-foreground">
                  {locale === 'id'
                    ? 'Spesialis Sumatra Barat & Mentawai'
                    : 'West Sumatra & Mentawai Specialist'}
                </p>
              </div>
            </div>
            <Button
              size="icon"
              variant="ghost"
              className="size-8 rounded-full"
              onClick={() => setOpen(false)}
              aria-label="Close AI Concierge"
            >
              <X className="size-4" />
            </Button>
          </header>

          {/* Messages */}
          <div
            ref={scrollRef}
            className="flex-1 space-y-4 overflow-y-auto px-4 py-4 text-sm"
          >
            {messages.length === 0 ? (
              <div className="space-y-3 rounded-xl border bg-muted/30 p-3.5">
                <p className="text-xs leading-relaxed text-muted-foreground">
                  {locale === 'id'
                    ? 'Halo! Saya siap membantu merencanakan perjalanan Sumatra Barat, aturan ferry Mentawai H-1, estimasi biaya IDR, hingga permintaan pemesanan.'
                    : 'Hi! Ask me about West Sumatra routes, Mentawai H-1 ferry rules, IDR trip budgets, or request a curated booking.'}
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {QUICK_PROMPTS[locale].map((prompt) => (
                    <button
                      key={prompt}
                      type="button"
                      disabled={isLoading}
                      onClick={() => handleQuickPrompt(prompt)}
                      className="rounded-full border bg-background px-2.5 py-1 text-left text-[11px] text-foreground transition-colors hover:border-primary/40 hover:bg-primary/5 disabled:opacity-50"
                    >
                      {prompt}
                    </button>
                  ))}
                </div>
              </div>
            ) : null}

            {messages.map((msg) => {
              const isUser = msg.role === 'user'
              return (
                <div
                  key={msg.id}
                  className={`flex ${isUser ? 'justify-end' : 'justify-start'}`}
                >
                  <div
                    className={
                      isUser
                        ? 'max-w-[85%] rounded-2xl rounded-br-sm bg-primary px-3.5 py-2.5 text-primary-foreground shadow-xs'
                        : 'max-w-[90%] space-y-2 rounded-2xl rounded-bl-sm bg-muted/70 px-3.5 py-2.5 text-foreground'
                    }
                  >
                    {msg.parts.map((part, idx) => {
                      if (part.type === 'text') {
                        return (
                          <p
                            key={idx}
                            className="whitespace-pre-wrap text-xs leading-relaxed"
                          >
                            {part.content}
                          </p>
                        )
                      }
                      if (part.type === 'tool-call') {
                        if (
                          part.state === 'approval-requested' &&
                          part.approval
                        ) {
                          return (
                            <ApprovalInterruptCard
                              key={part.id}
                              toolCallId={part.approval.id}
                              toolName={part.name}
                              input={
                                typeof part.arguments === 'string'
                                  ? (() => {
                                      try {
                                        return JSON.parse(
                                          part.arguments,
                                        ) as Record<string, unknown>
                                      } catch {
                                        return { raw: part.arguments }
                                      }
                                    })()
                                  : part.arguments
                              }
                              onApprove={() => resolveInterrupts(true)}
                              onDeny={() => resolveInterrupts(false)}
                            />
                          )
                        }
                        return (
                          <div
                            key={part.id}
                            className="inline-flex items-center gap-1.5 rounded-md border bg-background/80 px-2 py-1 text-[11px] text-muted-foreground"
                          >
                            <Wrench className="size-3" />
                            <span>{part.name}</span>
                            <span className="opacity-70">({part.state})</span>
                          </div>
                        )
                      }
                      return null
                    })}
                  </div>
                </div>
              )
            })}

            {isLoading ? (
              <div className="flex justify-start">
                <div className="inline-flex items-center gap-2 rounded-2xl rounded-bl-sm bg-muted/70 px-3.5 py-2.5 text-xs text-muted-foreground">
                  <Loader2 className="size-3.5 animate-spin text-primary" />
                  <span>
                    {locale === 'id' ? 'Sedang berpikir...' : 'Thinking...'}
                  </span>
                </div>
              </div>
            ) : null}

            {error ? (
              <div className="flex items-start gap-2 rounded-xl border border-destructive/30 bg-destructive/10 px-3 py-2.5 text-xs text-destructive">
                <AlertCircle className="mt-0.5 size-3.5 shrink-0" />
                <span>{error.message}</span>
              </div>
            ) : null}
          </div>

          {/* Input */}
          <form
            onSubmit={handleSubmit}
            className="flex items-center gap-2 border-t bg-background p-3"
          >
            <Input
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder={
                locale === 'id'
                  ? 'Tanya rute, harga IDR, atau booking...'
                  : 'Ask about routes, IDR prices, or booking...'
              }
              disabled={isLoading}
              className="rounded-full bg-muted/40 px-4 text-xs"
            />
            <Button
              type="submit"
              size="icon"
              disabled={isLoading || !input.trim()}
              className="size-9 shrink-0 rounded-full"
              aria-label={locale === 'id' ? 'Kirim pesan' : 'Send message'}
            >
              {isLoading ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <Send className="size-4" />
              )}
            </Button>
          </form>
        </aside>
      ) : null}
    </>
  )
}
