// REST calls used by the player and session layer (docs/contracts/openapi.yaml).

import type {
  CatalogResponse,
  CreateRoomRequest,
  CreateRoomResponse,
  ErrorPayload,
  Participant,
  Role,
  RoomSummary,
  RtcTokenResponse,
} from '../types'

/** Response of POST /rooms/{roomId}/join and /session/refresh (schema RoomSession). */
export interface RoomSession {
  roomId: string
  participantId: string
  displayName: string
  role: Role
  roomToken: string
  roomTokenExpiresAtMs: number
  wsUrl: string
}

/** REST error. `code` is the error code from the contract (ROOM_FULL, UNAUTHORIZED, ...). */
export class ApiError extends Error {
  readonly status: number
  readonly code: string

  constructor(status: number, code: string, message: string) {
    super(message)
    this.status = status
    this.code = code
  }
}

/**
 * Base URL of the REST API. Set VITE_API_URL in frontend/.env.local.
 * Default is the local mock server (frontend/mock-server).
 */
export function apiBaseUrl(): string {
  const configured = import.meta.env.VITE_API_URL as string | undefined
  if (configured) return configured
  return import.meta.env.PROD ? window.location.origin : 'http://localhost:8787'
}

async function request(path: string, init: RequestInit): Promise<Response> {
  let response: Response
  try {
    response = await fetch(`${apiBaseUrl()}${path}`, init)
  } catch {
    throw new ApiError(0, 'NETWORK_ERROR', 'Cannot reach the server.')
  }
  if (response.ok) return response

  let error: Partial<ErrorPayload> = {}
  try {
    const body = (await response.json()) as { error?: Partial<ErrorPayload> }
    error = body.error ?? {}
  } catch {
    // The body is not JSON. Use the status only.
  }
  throw new ApiError(response.status, error.code ?? 'UNKNOWN', error.message ?? response.statusText)
}

/**
 * Join a room as guest (or returning host when `cognitoToken` is provided).
 * `mockRole` is read by the mock server only; the real backend ignores unknown query parameters.
 */
export async function joinRoom(
  roomId: string,
  displayName: string,
  mockRole?: Role,
  cognitoToken?: string,
): Promise<RoomSession> {
  const query = mockRole ? `?role=${encodeURIComponent(mockRole)}` : ''
  const headers: Record<string, string> = { 'content-type': 'application/json' }
  if (cognitoToken) {
    headers.authorization = `Bearer ${cognitoToken}`
  }
  const response = await request(`/rooms/${encodeURIComponent(roomId)}/join${query}`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ displayName }),
  })
  return (await response.json()) as RoomSession
}

/** Get a fresh room token, or learn why connecting failed (ws-messages.md §5.3). */
export async function refreshSession(roomId: string, roomToken: string): Promise<RoomSession> {
  const response = await request(`/rooms/${encodeURIComponent(roomId)}/session/refresh`, {
    method: 'POST',
    headers: { authorization: `Bearer ${roomToken}` },
  })
  return (await response.json()) as RoomSession
}

/**
 * Ask for the CloudFront signed cookies. They are needed before HLS segments can load.
 * Must be called with `credentials: 'include'`, and again every 90 minutes.
 */
export async function requestMediaCookies(roomId: string, roomToken: string): Promise<void> {
  await request(`/rooms/${encodeURIComponent(roomId)}/media-cookies`, {
    method: 'POST',
    headers: { authorization: `Bearer ${roomToken}` },
    credentials: 'include',
  })
}

/**
 * Fetch the curated film catalog (F-1.1, F-5.1).
 * Public endpoint, returns list of available movies with posters and duration.
 */
export async function getCatalog(): Promise<CatalogResponse> {
  const response = await request('/catalog', { method: 'GET' })
  return (await response.json()) as CatalogResponse
}

/**
 * Fetch room summary before joining (F-1.3, F-1.4).
 * Returns room title, media info, host name, and capacity.
 */
export async function getRoomSummary(roomId: string): Promise<RoomSummary> {
  const response = await request(`/rooms/${encodeURIComponent(roomId)}`, {
    method: 'GET',
  })
  return (await response.json()) as RoomSummary
}

/**
 * Create a new room with a movie from the catalog (F-1.2, F-1.8).
 * Requires Cognito ID token of authenticated host.
 */
export async function createRoom(
  cognitoIdToken: string,
  payload: CreateRoomRequest,
): Promise<CreateRoomResponse> {
  const response = await request('/rooms', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${cognitoIdToken}`,
    },
    body: JSON.stringify(payload),
  })
  return (await response.json()) as CreateRoomResponse
}

/**
 * Request a short-lived LiveKit access token for room video chat (F-3.1, ADR-0004).
 */
export async function requestRtcToken(
  roomId: string,
  roomToken: string,
): Promise<RtcTokenResponse> {
  const response = await request(`/rooms/${encodeURIComponent(roomId)}/rtc-token`, {
    method: 'POST',
    headers: { authorization: `Bearer ${roomToken}` },
  })
  return (await response.json()) as RtcTokenResponse
}

/**
 * Grant playback controller permission to a participant (F-2.2). Host only.
 */
export async function grantController(
  roomId: string,
  participantId: string,
  roomToken: string,
): Promise<Participant> {
  const response = await request(
    `/rooms/${encodeURIComponent(roomId)}/controllers/${encodeURIComponent(participantId)}`,
    {
      method: 'PUT',
      headers: { authorization: `Bearer ${roomToken}` },
    },
  )
  return (await response.json()) as Participant
}

/**
 * Revoke playback controller permission from a participant (F-2.2). Host only.
 */
export async function revokeController(
  roomId: string,
  participantId: string,
  roomToken: string,
): Promise<Participant> {
  const response = await request(
    `/rooms/${encodeURIComponent(roomId)}/controllers/${encodeURIComponent(participantId)}`,
    {
      method: 'DELETE',
      headers: { authorization: `Bearer ${roomToken}` },
    },
  )
  return (await response.json()) as Participant
}

/**
 * Remove (kick) a participant from the room (F-1.6). Host only.
 */
export async function kickParticipant(
  roomId: string,
  participantId: string,
  roomToken: string,
): Promise<void> {
  await request(
    `/rooms/${encodeURIComponent(roomId)}/participants/${encodeURIComponent(participantId)}`,
    {
      method: 'DELETE',
      headers: { authorization: `Bearer ${roomToken}` },
    },
  )
}
