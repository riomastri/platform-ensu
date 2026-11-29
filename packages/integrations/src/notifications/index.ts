export interface NotificationDispatchInput {
  recipientEmail?: string | null
  recipientWhatsapp?: string | null
  subject: string
  bodyText: string
  bodyHtml?: string
}

export interface NotificationDispatchResult {
  channelUsed: 'email' | 'whatsapp'
  status: 'SENT' | 'FALLBACK_EMAIL' | 'FAILED'
  error?: string
}

export async function sendEmailNotification(input: {
  to: string
  subject: string
  bodyText: string
  bodyHtml?: string
}): Promise<{ ok: boolean; error?: string }> {
  const apiKey = process.env.EMAIL_API_KEY
  if (!apiKey || apiKey.startsWith('replace-')) {
    return { ok: false, error: 'EMAIL_API_KEY not configured' }
  }
  const from = process.env.EMAIL_FROM ?? 'noreply@encountersumatra.com'
  const response = await fetch('https://api.brevo.com/v3/smtp/email', {
    method: 'POST',
    headers: {
      'api-key': apiKey,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      sender: { email: from, name: 'Encounter Sumatra' },
      to: [{ email: input.to }],
      subject: input.subject,
      textContent: input.bodyText,
      htmlContent: input.bodyHtml,
    }),
  })

  if (!response.ok) {
    return { ok: false, error: `Email API ${response.status}` }
  }
  return { ok: true }
}

export async function sendWhatsappUtilityNotification(input: {
  to: string
  bodyText: string
}): Promise<{ ok: boolean; error?: string }> {
  const token = process.env.WHATSAPP_API_TOKEN
  const phoneId = process.env.WHATSAPP_PHONE_NUMBER_ID
  if (!token || !phoneId || token.startsWith('replace-')) {
    return { ok: false, error: 'WhatsApp credentials not configured' }
  }

  const response = await fetch(
    `https://graph.facebook.com/v21.0/${encodeURIComponent(phoneId)}/messages`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        to: input.to,
        type: 'text',
        text: { body: input.bodyText },
      }),
    },
  )

  if (!response.ok) {
    return { ok: false, error: `WhatsApp API ${response.status}` }
  }
  return { ok: true }
}

/**
 * Mengirim notifikasi dengan pola email-first fallback:
 * Jika WhatsApp gagal atau tidak tersedia, otomatis beralih ke email.
 */
export async function dispatchNotificationWithEmailFallback(
  input: NotificationDispatchInput,
): Promise<NotificationDispatchResult> {
  if (input.recipientWhatsapp) {
    const waRes = await sendWhatsappUtilityNotification({
      to: input.recipientWhatsapp,
      bodyText: input.bodyText,
    })
    if (waRes.ok) {
      return { channelUsed: 'whatsapp', status: 'SENT' }
    }

    if (input.recipientEmail) {
      const emailRes = await sendEmailNotification({
        to: input.recipientEmail,
        subject: input.subject,
        bodyText: input.bodyText,
        bodyHtml: input.bodyHtml,
      })
      if (emailRes.ok) {
        return {
          channelUsed: 'email',
          status: 'FALLBACK_EMAIL',
          error: waRes.error,
        }
      }
      return {
        channelUsed: 'email',
        status: 'FAILED',
        error: `WA: ${waRes.error}; Email: ${emailRes.error}`,
      }
    }
    return { channelUsed: 'whatsapp', status: 'FAILED', error: waRes.error }
  }

  if (input.recipientEmail) {
    const emailRes = await sendEmailNotification({
      to: input.recipientEmail,
      subject: input.subject,
      bodyText: input.bodyText,
      bodyHtml: input.bodyHtml,
    })
    return {
      channelUsed: 'email',
      status: emailRes.ok ? 'SENT' : 'FAILED',
      error: emailRes.error,
    }
  }

  return {
    channelUsed: 'email',
    status: 'FAILED',
    error: 'No recipient contact available.',
  }
}
