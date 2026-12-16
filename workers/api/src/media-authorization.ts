export type MediaVisibility = 'public' | 'exclusive'
export type MediaMode = 'full' | 'preview'

export function paymentsEnabled(value: string | undefined): boolean {
  return value === 'true'
}

export function playbackModeForViewer(
  visibility: MediaVisibility,
  userId: string | null,
  creatorId: string,
  hasEntitlement: boolean,
): MediaMode {
  if (visibility === 'exclusive' && userId !== creatorId && !hasEntitlement) return 'preview'
  return 'full'
}

export function canReadMediaAsset(
  visibility: MediaVisibility,
  mode: MediaMode,
  userId: string | null,
  creatorId: string,
  hasEntitlement: boolean,
): boolean {
  return visibility !== 'exclusive' || mode === 'preview' ||
    userId === creatorId || hasEntitlement
}

export type MultipartPartMetadata = {
  partNumber: number
  etag: string
  size?: number
}

const minimumPartBytes = 5 * 1024 * 1024
const maximumPartBytes = 100 * 1024 * 1024

export function multipartPartsMatchReservation(
  actualParts: readonly MultipartPartMetadata[],
  suppliedParts: readonly MultipartPartMetadata[],
  expectedBytes: number,
): boolean {
  if (!Number.isSafeInteger(expectedBytes) || expectedBytes < 1 || actualParts.length !== suppliedParts.length) {
    return false
  }

  const actual = [...actualParts].sort((left, right) => left.partNumber - right.partNumber)
  const supplied = [...suppliedParts].sort((left, right) => left.partNumber - right.partNumber)
  let actualBytes = 0

  for (let index = 0; index < actual.length; index += 1) {
    const part = actual[index]
    const confirmation = supplied[index]
    if (
      !part || !confirmation ||
      part.partNumber !== index + 1 ||
      confirmation.partNumber !== part.partNumber ||
      confirmation.etag !== part.etag ||
      typeof part.size !== 'number' ||
      !Number.isSafeInteger(part.size) ||
      part.size < 1 ||
      part.size > maximumPartBytes ||
      (index < actual.length - 1 && part.size < minimumPartBytes)
    ) {
      return false
    }
    actualBytes += part.size
  }

  return actualBytes === expectedBytes
}
