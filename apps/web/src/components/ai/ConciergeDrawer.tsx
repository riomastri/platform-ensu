import { useMemo, useState } from 'react'
import { useChat, fetchServerSentEvents } from '@tanstack/ai-react'
import {
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Input,
} from '@encounter/ui'
import type { Locale } from '@encounter/shared'
import { Bot, Send, Sparkles, X } from 'lucide-react'

import { ApprovalInterruptCard } from './ApprovalInterruptCard'

export function ConciergeDrawer({
  locale,
  contextHint,
}: {
  locale: Locale
  contextHint?: string
}) {
  const [open, setOpen] = useState(false)
  const [input, setInput] = useState('')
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

  const handleSubmit = async (e: React.SubmitEvent) => {
    e.preventDefault()
    const trimmed = input.trim()
    if (!trimmed || isLoading) return
    setInput('')
    await sendMessage(trimmed)
  }

  return (
    <>
      <div className="fixed right-5 bottom-5 z-40">
        <Button
          size="lg"
          className="rounded-full shadow-lg"
          onClick={() => setOpen((v) => !v)}
        >
          <Sparkles className="mr-2 size-4" />
          {locale === 'id' ? 'AI Concierge Sumatra' : 'Sumatra AI Concierge'}
        </Button>
      </div>

      {open ? (
        <aside className="fixed right-4 bottom-20 z-50 w-[min(92vw,420px)]">
          <Card className="flex h-135 flex-col shadow-2xl">
            <CardHeader className="flex flex-row items-center justify-between border-b py-3">
              <CardTitle className="flex items-center gap-2 text-sm font-semibold">
                <Bot className="size-4 text-primary" />
                <span>AI Concierge Core</span>
              </CardTitle>
              <Button
                size="icon"
                variant="ghost"
                onClick={() => setOpen(false)}
                aria-label="Close AI Concierge"
              >
                <X className="size-4" />
              </Button>
            </CardHeader>

            <CardContent className="flex-1 space-y-3 overflow-y-auto p-4 text-sm">
              {messages.length === 0 ? (
                <p className="text-xs text-muted-foreground">
                  {locale === 'id'
                    ? 'Tanyakan destinasi Sumatra Barat, Mentawai H-1, estimasi biaya IDR, atau ajukan permintaan pemesanan.'
                    : 'Ask about West Sumatra, Mentawai H-1 ferry rules, IDR trip budgets, or request a curated booking.'}
                </p>
              ) : null}

              {messages.map((msg) => (
                <div
                  key={msg.id}
                  className={
                    msg.role === 'user'
                      ? 'ml-8 rounded-lg bg-primary px-3 py-2 text-primary-foreground'
                      : 'mr-4 space-y-2 rounded-lg bg-muted px-3 py-2 text-foreground'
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
                          className="rounded border bg-background/70 px-2 py-1 text-[11px] text-muted-foreground"
                        >
                          Tool: <code>{part.name}</code> ({part.state})
                        </div>
                      )
                    }
                    return null
                  })}
                </div>
              ))}

              {error ? (
                <p className="text-xs text-destructive">{error.message}</p>
              ) : null}
            </CardContent>

            <form
              onSubmit={handleSubmit}
              className="flex items-center gap-2 border-t p-3"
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
              />
              <Button
                type="submit"
                size="icon"
                disabled={isLoading || !input.trim()}
              >
                <Send className="size-4" />
              </Button>
            </form>
          </Card>
        </aside>
      ) : null}
    </>
  )
}
