export const CANONICAL_JSON_VERSION = 'v1' as const

export class CanonicalJsonError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'CanonicalJsonError'
  }
}

function isPlainObject(value: object): value is Record<string, unknown> {
  const proto = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

function compareUtf16(a: string, b: string): number {
  if (a < b) return -1
  if (a > b) return 1
  return 0
}

function serializeCanonicalV1(value: unknown): string {
  if (value === null) {
    return 'null'
  }

  switch (typeof value) {
    case 'boolean':
      return value ? 'true' : 'false'

    case 'number': {
      if (!Number.isFinite(value)) {
        throw new CanonicalJsonError(
          `Canonical JSON v1 rejects non-finite number: ${String(value)}`,
        )
      }
      const normalized = Object.is(value, -0) ? 0 : value
      return JSON.stringify(normalized)
    }

    case 'string':
      return JSON.stringify(value.normalize('NFC'))

    case 'undefined':
    case 'bigint':
    case 'symbol':
    case 'function':
      throw new CanonicalJsonError(
        `Canonical JSON v1 does not support type: ${typeof value}`,
      )

    case 'object': {
      if (Array.isArray(value)) {
        const items: string[] = []
        for (let i = 0; i < value.length; i += 1) {
          if (!(i in value) || value[i] === undefined) {
            throw new CanonicalJsonError(
              `Canonical JSON v1 rejects undefined or sparse array element at index ${i}`,
            )
          }
          items.push(serializeCanonicalV1(value[i]))
        }
        return `[${items.join(',')}]`
      }

      if (!isPlainObject(value)) {
        const tag = Object.prototype.toString.call(value)
        throw new CanonicalJsonError(
          `Canonical JSON v1 rejects non-plain object: ${tag}`,
        )
      }

      const normalizedEntries = new Map<string, unknown>()
      for (const key of Object.keys(value)) {
        const propVal = value[key]
        if (propVal === undefined) {
          continue
        }
        const normalizedKey = key.normalize('NFC')
        if (normalizedEntries.has(normalizedKey)) {
          throw new CanonicalJsonError(
            `Canonical JSON v1 key collision after NFC normalization: ${normalizedKey}`,
          )
        }
        normalizedEntries.set(normalizedKey, propVal)
      }

      const sortedKeys = [...normalizedEntries.keys()].sort(compareUtf16)
      const pairs = sortedKeys.map(
        (k) => `${JSON.stringify(k)}:${serializeCanonicalV1(normalizedEntries.get(k))}`,
      )
      return `{${pairs.join(',')}}`
    }

    default:
      throw new CanonicalJsonError(
        `Canonical JSON v1 encountered unsupported value`,
      )
  }
}

/**
 * Deterministic Canonical JSON v1 serializer (§13.1):
 * - Strings and object keys normalized to Unicode NFC
 * - Object keys sorted lexicographically by UTF-16 code unit
 * - Finite numbers only (-0 normalized to 0)
 * - Explicit null preserved; undefined object properties omitted
 * - Array order preserved; sparse/undefined array items and unsupported types rejected
 */
export function canonicalJsonV1(value: unknown): string {
  return serializeCanonicalV1(value)
}
