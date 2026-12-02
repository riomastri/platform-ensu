import {
  queryDokuTransactionStatus,
  signDokuRequest,
  type DokuConfig,
} from '@encounter/integrations/doku'
import { afterEach, describe, expect, it, vi } from 'vitest'

const testConfig: DokuConfig = {
  clientId: 'BRN-STATUS-TEST-001',
  secretKey: 'SK-STATUS-TEST-SECRET',
  baseUrl: 'https://api-sandbox.doku.com',
}

function stubStatusFetch(body: unknown, status = 200) {
  const fetchMock = vi.fn(
    async () =>
      new Response(JSON.stringify(body), {
        status,
        headers: { 'Content-Type': 'application/json' },
      }),
  )
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

describe('queryDokuTransactionStatus direct adapter contract (TASK 25.4.6.3)', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  describe('order.currency normalization', () => {
    it('normalizes explicit "IDR" to "IDR"', async () => {
      stubStatusFetch({
        transaction: { status: 'SUCCESS' },
        order: { amount: 1_250_000, currency: 'IDR' },
      })

      const result = await queryDokuTransactionStatus('DOKU-REF-1', testConfig)

      expect(result.currency).toBe('IDR')
    })

    it('normalizes lowercase and whitespace-padded "idr" to "IDR"', async () => {
      for (const rawCurrency of ['idr', '  idr  ', '\tidr\n']) {
        stubStatusFetch({
          transaction: { status: 'SUCCESS' },
          order: { amount: 1_250_000, currency: rawCurrency },
        })

        const result = await queryDokuTransactionStatus('DOKU-REF-2', testConfig)

        expect(result.currency, `rawCurrency=${JSON.stringify(rawCurrency)}`).toBe(
          'IDR',
        )
      }
    })

    it('preserves explicit non-IDR currencies as distinguishable uppercase codes', async () => {
      for (const [rawCurrency, expected] of [
        ['USD', 'USD'],
        ['sgd', 'SGD'],
        ['  eur ', 'EUR'],
      ] as const) {
        stubStatusFetch({
          transaction: { status: 'SUCCESS' },
          order: { amount: 100, currency: rawCurrency },
        })

        const result = await queryDokuTransactionStatus('DOKU-REF-3', testConfig)

        expect(result.currency).toBe(expected)
        expect(result.currency).not.toBe('IDR')
      }
    })

    it('leaves omitted order.currency as undefined without synthesizing IDR', async () => {
      for (const orderPayload of [{ amount: 1_250_000 }, undefined]) {
        stubStatusFetch({
          transaction: { status: 'SUCCESS' },
          ...(orderPayload !== undefined ? { order: orderPayload } : {}),
        })

        const result = await queryDokuTransactionStatus('DOKU-REF-4', testConfig)

        expect(result.currency).toBeUndefined()
        expect('currency' in result).toBe(false)
      }
    })

    it('leaves null order.currency as undefined', async () => {
      stubStatusFetch({
        transaction: { status: 'SUCCESS' },
        order: { amount: 1_250_000, currency: null },
      })

      const result = await queryDokuTransactionStatus('DOKU-REF-5', testConfig)

      expect(result.currency).toBeUndefined()
      expect('currency' in result).toBe(false)
    })

    it('leaves blank or whitespace-only currency as undefined', async () => {
      for (const blankCurrency of ['', '   ', '\t\n']) {
        stubStatusFetch({
          transaction: { status: 'SUCCESS' },
          order: { amount: 1_250_000, currency: blankCurrency },
        })

        const result = await queryDokuTransactionStatus('DOKU-REF-6', testConfig)

        expect(result.currency).toBeUndefined()
        expect('currency' in result).toBe(false)
      }
    })

    it('leaves unexpected non-string currency values as undefined without synthesizing IDR', async () => {
      for (const nonStringCurrency of [123, true, false, {}, ['IDR']]) {
        stubStatusFetch({
          transaction: { status: 'SUCCESS' },
          order: { amount: 1_250_000, currency: nonStringCurrency },
        })

        const result = await queryDokuTransactionStatus('DOKU-REF-7', testConfig)

        expect(result.currency).toBeUndefined()
        expect('currency' in result).toBe(false)
      }
    })
  })

  describe('split_settlement normalization', () => {
    it('maps explicit valid provider statuses (APPLIED, NOT_APPLICABLE, RECONCILED)', async () => {
      const cases = [
        {
          desc: 'APPLIED with fallback_to_default=false',
          split_settlement: { status: 'APPLIED', fallback_to_default: false },
          expected: 'APPLIED',
        },
        {
          desc: 'lowercase/padded APPLIED without fallback_to_default',
          split_settlement: { status: ' applied ' },
          expected: 'APPLIED',
        },
        {
          desc: 'NOT_APPLICABLE without fallback_to_default',
          split_settlement: { status: 'NOT_APPLICABLE' },
          expected: 'NOT_APPLICABLE',
        },
        {
          desc: 'NOT_APPLICABLE with fallback_to_default=false',
          split_settlement: {
            status: 'NOT_APPLICABLE',
            fallback_to_default: false,
          },
          expected: 'NOT_APPLICABLE',
        },
        {
          desc: 'RECONCILED without fallback_to_default',
          split_settlement: { status: 'RECONCILED' },
          expected: 'RECONCILED',
        },
        {
          desc: 'lowercase reconciled with fallback_to_default=false',
          split_settlement: {
            status: 'reconciled',
            fallback_to_default: false,
          },
          expected: 'RECONCILED',
        },
      ] as const

      for (const tc of cases) {
        stubStatusFetch({
          transaction: { status: 'SUCCESS' },
          order: { amount: 1_000_000, currency: 'IDR' },
          split_settlement: tc.split_settlement,
        })

        const result = await queryDokuTransactionStatus('DOKU-SPLIT-1', testConfig)

        expect(result.splitSettlementStatus, tc.desc).toBe(tc.expected)
      }
    })

    it('maps fallback_to_default: true to FALLBACK_DEFAULT_ACCOUNT according to adapter precedence', async () => {
      const cases = [
        {
          desc: 'fallback_to_default=true without status',
          split_settlement: { fallback_to_default: true },
        },
        {
          desc: 'fallback_to_default=true overrides APPLIED status',
          split_settlement: { status: 'APPLIED', fallback_to_default: true },
        },
        {
          desc: 'fallback_to_default=true overrides NOT_APPLICABLE status',
          split_settlement: {
            status: 'NOT_APPLICABLE',
            fallback_to_default: true,
          },
        },
        {
          desc: 'explicit FALLBACK_DEFAULT_ACCOUNT status with fallback_to_default=false',
          split_settlement: {
            status: 'FALLBACK_DEFAULT_ACCOUNT',
            fallback_to_default: false,
          },
        },
      ]

      for (const tc of cases) {
        stubStatusFetch({
          transaction: { status: 'SUCCESS' },
          order: { amount: 1_000_000, currency: 'IDR' },
          split_settlement: tc.split_settlement,
        })

        const result = await queryDokuTransactionStatus('DOKU-SPLIT-2', testConfig)

        expect(result.splitSettlementStatus, tc.desc).toBe(
          'FALLBACK_DEFAULT_ACCOUNT',
        )
      }
    })

    it('keeps explicit NOT_APPLICABLE distinguishable from omitted split_settlement', async () => {
      stubStatusFetch({
        transaction: { status: 'SUCCESS' },
        order: { amount: 1_000_000, currency: 'IDR' },
        split_settlement: { status: 'NOT_APPLICABLE' },
      })
      const explicitResult = await queryDokuTransactionStatus(
        'DOKU-SPLIT-EXPLICIT',
        testConfig,
      )

      stubStatusFetch({
        transaction: { status: 'SUCCESS' },
        order: { amount: 1_000_000, currency: 'IDR' },
      })
      const omittedResult = await queryDokuTransactionStatus(
        'DOKU-SPLIT-OMITTED',
        testConfig,
      )

      expect(explicitResult.splitSettlementStatus).toBe('NOT_APPLICABLE')
      expect(omittedResult.splitSettlementStatus).toBeUndefined()
      expect('splitSettlementStatus' in omittedResult).toBe(false)
    })

    it('leaves absent, null, non-object, empty, invalid, or malformed split_settlement as undefined without synthesizing NOT_APPLICABLE', async () => {
      const invalidCases: Array<{ desc: string; split_settlement: unknown }> = [
        { desc: 'omitted split_settlement', split_settlement: undefined },
        { desc: 'null split_settlement', split_settlement: null },
        { desc: 'string non-object', split_settlement: 'NOT_APPLICABLE' },
        { desc: 'number non-object', split_settlement: 42 },
        { desc: 'boolean non-object', split_settlement: true },
        { desc: 'array non-object', split_settlement: ['APPLIED'] },
        { desc: 'empty object', split_settlement: {} },
        {
          desc: 'missing fallback_to_default with non-string status',
          split_settlement: { status: 123 },
        },
        {
          desc: 'invalid non-boolean fallback_to_default string',
          split_settlement: { status: 'APPLIED', fallback_to_default: 'true' },
        },
        {
          desc: 'invalid non-boolean fallback_to_default number',
          split_settlement: { status: 'APPLIED', fallback_to_default: 1 },
        },
        {
          desc: 'invalid non-boolean fallback_to_default null',
          split_settlement: { status: 'APPLIED', fallback_to_default: null },
        },
        {
          desc: 'invalid non-boolean fallback_to_default without status',
          split_settlement: { fallback_to_default: 'false' },
        },
        {
          desc: 'unrecognized status string',
          split_settlement: { status: 'UNKNOWN_STATUS' },
        },
        {
          desc: 'blank status string',
          split_settlement: { status: '   ' },
        },
        {
          desc: 'malformed nested status object',
          split_settlement: { status: { value: 'APPLIED' } },
        },
        {
          desc: 'malformed nested status array',
          split_settlement: { status: ['APPLIED'] },
        },
        {
          desc: 'malformed nested wrapper without top-level status',
          split_settlement: { nested: { status: 'APPLIED' } },
        },
      ]

      for (const tc of invalidCases) {
        stubStatusFetch({
          transaction: { status: 'SUCCESS' },
          order: { amount: 1_000_000, currency: 'IDR' },
          ...(tc.split_settlement !== undefined
            ? { split_settlement: tc.split_settlement }
            : {}),
        })

        const result = await queryDokuTransactionStatus('DOKU-SPLIT-BAD', testConfig)

        expect(result.splitSettlementStatus, tc.desc).toBeUndefined()
        expect('splitSettlementStatus' in result, tc.desc).toBe(false)
        expect(result.splitSettlementStatus, tc.desc).not.toBe('NOT_APPLICABLE')
      }
    })
  })

  describe('core status response and transport contract', () => {
    it('sends signed GET request with URL-encoded gatewayReference and returns matching reference', async () => {
      const fetchMock = stubStatusFetch({
        transaction: { status: 'SUCCESS' },
        order: { amount: 500_000, currency: 'IDR' },
      })

      const gatewayReference = 'DOKU-REF/WITH SPACE'
      const result = await queryDokuTransactionStatus(
        gatewayReference,
        testConfig,
      )

      expect(result.gatewayReference).toBe(gatewayReference)
      expect(fetchMock).toHaveBeenCalledTimes(1)

      const [calledUrl, calledInit] = fetchMock.mock.calls[0] as unknown as [
        string,
        RequestInit,
      ]
      const expectedTarget = `/orders/v1/status/${encodeURIComponent(gatewayReference)}`
      expect(calledUrl).toBe(`${testConfig.baseUrl}${expectedTarget}`)
      expect(calledInit.method).toBe('GET')

      const headers = calledInit.headers as Record<string, string>
      expect(headers['Client-Id']).toBe(testConfig.clientId)
      expect(headers['Request-Id']).toContain(`status-${gatewayReference}-`)
      expect(headers['Request-Timestamp']).toMatch(
        /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/,
      )
      expect(headers.Signature).toBe(
        signDokuRequest({
          clientId: testConfig.clientId,
          requestId: headers['Request-Id'],
          requestTimestamp: headers['Request-Timestamp'],
          requestTarget: expectedTarget,
          rawBody: '',
          secretKey: testConfig.secretKey,
        }),
      )
    })

    it('normalizes paymentStatus across SUCCESS, FAILED, EXPIRED, and PENDING fallbacks', async () => {
      const cases = [
        ['SUCCESS', 'SUCCESS'],
        ['success', 'SUCCESS'],
        ['FAILED', 'FAILED'],
        ['failed', 'FAILED'],
        ['EXPIRED', 'EXPIRED'],
        ['expired', 'EXPIRED'],
        ['PENDING', 'PENDING'],
        ['IN_PROGRESS', 'PENDING'],
        [undefined, 'PENDING'],
      ] as const

      for (const [rawStatus, expectedStatus] of cases) {
        stubStatusFetch({
          transaction: rawStatus !== undefined ? { status: rawStatus } : {},
          order: { amount: 100_000, currency: 'IDR' },
        })

        const result = await queryDokuTransactionStatus('DOKU-STAT', testConfig)
        expect(result.paymentStatus).toBe(expectedStatus)
      }
    })

    it('parses positive integer order.amount into bigint and defaults invalid amounts to 0n', async () => {
      const cases: Array<[unknown, bigint]> = [
        [2_500_000, 2_500_000n],
        [0, 0n],
        [-100, 0n],
        [123.45, 0n],
        ['2500000', 0n],
        [null, 0n],
        [undefined, 0n],
      ]

      for (const [rawAmount, expectedAmount] of cases) {
        stubStatusFetch({
          transaction: { status: 'SUCCESS' },
          order: { amount: rawAmount, currency: 'IDR' },
        })

        const result = await queryDokuTransactionStatus('DOKU-AMT', testConfig)
        expect(result.amountIdr).toBe(expectedAmount)
      }
    })

    it('normalizes optional paymentChannel and omits blank or non-string channels', async () => {
      stubStatusFetch({
        transaction: { status: 'SUCCESS' },
        order: { amount: 100_000, currency: 'IDR' },
        channel: { id: '  VIRTUAL_ACCOUNT_BCA  ' },
      })
      const withChannel = await queryDokuTransactionStatus(
        'DOKU-CHAN-1',
        testConfig,
      )
      expect(withChannel.paymentChannel).toBe('VIRTUAL_ACCOUNT_BCA')

      for (const channel of [undefined, { id: '   ' }, { id: null }, { id: 99 }]) {
        stubStatusFetch({
          transaction: { status: 'SUCCESS' },
          order: { amount: 100_000, currency: 'IDR' },
          ...(channel !== undefined ? { channel } : {}),
        })

        const withoutChannel = await queryDokuTransactionStatus(
          'DOKU-CHAN-2',
          testConfig,
        )
        expect(withoutChannel.paymentChannel).toBeUndefined()
        expect('paymentChannel' in withoutChannel).toBe(false)
      }
    })

    it('throws provider error on non-OK HTTP responses', async () => {
      stubStatusFetch({ error: 'internal error' }, 502)

      await expect(
        queryDokuTransactionStatus('DOKU-ERR-502', testConfig),
      ).rejects.toThrow('DOKU status query failed (502).')
    })

    it('rejects on invalid JSON body and safely defaults empty JSON object responses', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn(
          async () =>
            new Response('<html>bad gateway</html>', {
              status: 200,
              headers: { 'Content-Type': 'text/html' },
            }),
        ),
      )

      await expect(
        queryDokuTransactionStatus('DOKU-BAD-JSON', testConfig),
      ).rejects.toThrow()

      stubStatusFetch({})
      const emptyResult = await queryDokuTransactionStatus(
        'DOKU-EMPTY-JSON',
        testConfig,
      )
      expect(emptyResult).toEqual({
        gatewayReference: 'DOKU-EMPTY-JSON',
        paymentStatus: 'PENDING',
        amountIdr: 0n,
      })
    })
  })
})
