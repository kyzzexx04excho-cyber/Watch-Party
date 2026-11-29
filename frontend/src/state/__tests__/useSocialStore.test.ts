import { beforeEach, describe, expect, it } from 'vitest'
import { useSocialStore } from '../useSocialStore'
import type { Participant } from '../../types'

describe('useSocialStore', () => {
  beforeEach(() => {
    useSocialStore.setState({
      participants: [],
      selfParticipantId: 'p_test',
      selfRole: 'viewer',
      messages: [],
      activeReactions: [],
      chatError: null,
      reactionError: null,
      chatWindowCount: 0,
      reactionWindowCount: 0,
      lastChatWindowResetMs: Date.now(),
      lastReactionWindowResetMs: Date.now(),
    })
  })

  it('enforces chat rate limit (max 5 per 10s window)', () => {
    const store = useSocialStore.getState()

    for (let i = 0; i < 5; i++) {
      expect(store.canSendChat()).toBe(true)
      store.recordChatSent()
    }

    // 6th message should be rejected within the same window
    expect(useSocialStore.getState().canSendChat()).toBe(false)
  })

  it('enforces reaction rate limit (max 10 per 10s window)', () => {
    const store = useSocialStore.getState()

    for (let i = 0; i < 10; i++) {
      expect(store.canSendReaction()).toBe(true)
      store.recordReactionSent()
    }

    // 11th reaction should be rejected within the same window
    expect(useSocialStore.getState().canSendReaction()).toBe(false)
  })

  it('preserves host presence when disconnected but removes guests (BR-7 & AC-1.5.2)', () => {
    const host: Participant = {
      participantId: 'p_host',
      displayName: 'Alice (Host)',
      role: 'host',
      playerStatus: 'ready',
      connected: true,
      joinedAtMs: 1000,
    }

    const guest: Participant = {
      participantId: 'p_guest',
      displayName: 'Budi (Guest)',
      role: 'viewer',
      playerStatus: 'ready',
      connected: true,
      joinedAtMs: 2000,
    }

    useSocialStore.getState().onParticipantJoined(host)
    useSocialStore.getState().onParticipantJoined(guest)

    expect(useSocialStore.getState().participants.length).toBe(2)

    // Disconnect guest -> removed
    useSocialStore.getState().onParticipantLeft('p_guest', 'disconnected')
    expect(useSocialStore.getState().participants.some((p) => p.participantId === 'p_guest')).toBe(
      false
    )

    // Disconnect host -> remains in participant list
    useSocialStore.getState().onParticipantLeft('p_host', 'disconnected')
    expect(useSocialStore.getState().participants.some((p) => p.participantId === 'p_host')).toBe(
      true
    )
  })

  it('updates host connected status to false on participant.updated (PRD BR-7)', () => {
    const host: Participant = {
      participantId: 'p_host',
      displayName: 'Alice',
      role: 'host',
      playerStatus: 'ready',
      connected: true,
      joinedAtMs: 1000,
    }

    useSocialStore.getState().onParticipantJoined(host)

    useSocialStore.getState().onParticipantUpdated({
      ...host,
      connected: false,
    })

    const updatedHost = useSocialStore
      .getState()
      .participants.find((p) => p.participantId === 'p_host')
    expect(updatedHost?.connected).toBe(false)
  })

  it('resets local rate windows and errors on a fresh snapshot', () => {
    const store = useSocialStore.getState()
    for (let i = 0; i < 5; i++) {
      store.recordChatSent()
      store.recordReactionSent()
    }
    store.setChatError('chat error')
    store.setReactionError('reaction error')
    expect(useSocialStore.getState().canSendChat()).toBe(false)

    store.setInitialSnapshot([], [], { participantId: 'p_self', role: 'viewer' })

    const snapshot = useSocialStore.getState()
    expect(snapshot.chatError).toBeNull()
    expect(snapshot.reactionError).toBeNull()
    expect(snapshot.chatWindowCount).toBe(0)
    expect(snapshot.reactionWindowCount).toBe(0)
    expect(snapshot.canSendChat()).toBe(true)
  })

  it('deduplicates chat messages by messageId and adds unknown participants', () => {
    const store = useSocialStore.getState()
    const message = {
      messageId: 'm1',
      participantId: 'p_1',
      displayName: 'User',
      text: 'first',
      createdAtMs: 1000,
    }
    store.addChatMessage(message)
    store.addChatMessage({ ...message, text: 'edited' })

    expect(useSocialStore.getState().messages).toHaveLength(1)
    expect(useSocialStore.getState().messages[0]?.text).toBe('edited')

    store.onParticipantUpdated({
      participantId: 'p_1',
      displayName: 'User',
      role: 'viewer',
      playerStatus: 'ready',
      connected: true,
      joinedAtMs: 1000,
    })
    expect(useSocialStore.getState().participants).toHaveLength(1)
  })

  it('caps simultaneous active reactions at 20 and resets cleanly', () => {
    const store = useSocialStore.getState()
    for (let i = 0; i < 25; i += 1) {
      store.triggerReaction(`p_${i}`, 'heart')
    }

    const reactions = useSocialStore.getState().activeReactions
    expect(reactions).toHaveLength(20)
    expect(reactions[0]?.participantId).toBe('p_5')
    expect(reactions[19]?.participantId).toBe('p_24')

    store.addChatMessage({
      messageId: 'm1',
      participantId: 'p_1',
      displayName: 'User',
      text: 'hi',
      createdAtMs: 1000,
    })
    store.reset()

    const afterReset = useSocialStore.getState()
    expect(afterReset.participants).toHaveLength(0)
    expect(afterReset.messages).toHaveLength(0)
    expect(afterReset.activeReactions).toHaveLength(0)
    expect(afterReset.selfParticipantId).toBeNull()
    expect(afterReset.selfRole).toBe('viewer')
  })
})
