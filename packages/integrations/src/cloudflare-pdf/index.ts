export interface RenderPdfInput {
  html: string
  accountId?: string
  apiToken?: string
}

/**
 * Merender PDF melalui Cloudflare Browser Run (`/pdf`) agar VPS 4 GB tetap ringan
 * tanpa menjalankan headless Chromium lokal.
 */
export async function renderPdfViaCloudflareBrowserRun(
  input: RenderPdfInput,
): Promise<Uint8Array> {
  const accountId = input.accountId ?? process.env.CLOUDFLARE_ACCOUNT_ID ?? ''
  const apiToken = input.apiToken ?? process.env.CLOUDFLARE_API_TOKEN ?? ''

  if (!accountId || !apiToken) {
    throw new Error(
      'CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN are required for Browser Run /pdf.',
    )
  }

  const endpoint = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/browser-rendering/pdf`
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      html: input.html,
      pdfOptions: {
        format: 'A4',
        printBackground: true,
      },
    }),
  })

  if (!response.ok) {
    const errText = await response.text()
    throw new Error(
      `Cloudflare Browser Run /pdf failed (${response.status}): ${errText}`,
    )
  }

  const arrayBuffer = await response.arrayBuffer()
  return new Uint8Array(arrayBuffer)
}
