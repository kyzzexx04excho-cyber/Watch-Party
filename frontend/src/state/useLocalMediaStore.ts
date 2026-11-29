import { create } from 'zustand'
import { mapMediaDeviceError } from '../video/mediaErrors'

export interface LocalDeviceOption {
  kind: MediaDeviceKind
  label: string
}

interface LocalMediaState {
  stream: MediaStream | null
  starting: boolean
  cameraOn: boolean
  micOn: boolean
  error: string | null
  notice: string | null
  devices: LocalDeviceOption[]
  start: () => Promise<void>
  stop: () => void
  toggleCamera: () => void
  toggleMic: () => void
}

async function requestMedia(): Promise<{ stream: MediaStream; notice: string | null }> {
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true })
    return { stream, notice: null }
  } catch (firstError) {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: true })
      return { stream, notice: 'Mikrofon tidak tersedia; hanya kamera yang diuji.' }
    } catch {
      // Try audio-only below.
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      return { stream, notice: 'Kamera tidak tersedia; hanya mikrofon yang diuji.' }
    } catch {
      throw firstError
    }
  }
}

function stopStream(stream: MediaStream | null): void {
  stream?.getTracks().forEach((track) => track.stop())
}

let startGeneration = 0

export const useLocalMediaStore = create<LocalMediaState>((set, get) => ({
  stream: null,
  starting: false,
  cameraOn: false,
  micOn: false,
  error: null,
  notice: null,
  devices: [],

  start: async () => {
    if (get().starting || get().stream) return
    if (!navigator.mediaDevices?.getUserMedia) {
      set({ error: 'Browser ini tidak mendukung akses kamera atau mikrofon.' })
      return
    }

    const generation = ++startGeneration
    set({ starting: true, error: null, notice: null })

    try {
      const result = await requestMedia()
      if (generation !== startGeneration) {
        stopStream(result.stream)
        return
      }

      const videoTracks = result.stream.getVideoTracks()
      const audioTracks = result.stream.getAudioTracks()
      set({
        stream: result.stream,
        starting: false,
        cameraOn: videoTracks.length > 0 && videoTracks.every((track) => track.enabled),
        micOn: audioTracks.length > 0 && audioTracks.every((track) => track.enabled),
        notice: result.notice,
      })

      try {
        const allDevices = await navigator.mediaDevices.enumerateDevices()
        if (generation !== startGeneration) return
        set({
          devices: allDevices
            .filter((device) => device.kind === 'videoinput' || device.kind === 'audioinput')
            .map((device) => ({ kind: device.kind, label: device.label || 'Tanpa label' })),
        })
      } catch {
        if (generation === startGeneration) set({ devices: [] })
      }
    } catch (err) {
      if (generation !== startGeneration) return
      set({ error: mapMediaDeviceError(err, 'kamera/mikrofon'), starting: false })
    }
  },

  stop: () => {
    startGeneration += 1
    const { stream } = get()
    stopStream(stream)
    set({
      stream: null,
      starting: false,
      cameraOn: false,
      micOn: false,
      error: null,
      notice: null,
      devices: [],
    })
  },

  toggleCamera: () => {
    const { stream, cameraOn } = get()
    if (!stream) return
    const tracks = stream.getVideoTracks()
    if (tracks.length === 0) return
    const next = !cameraOn
    tracks.forEach((track) => {
      track.enabled = next
    })
    set({ cameraOn: next })
  },

  toggleMic: () => {
    const { stream, micOn } = get()
    if (!stream) return
    const tracks = stream.getAudioTracks()
    if (tracks.length === 0) return
    const next = !micOn
    tracks.forEach((track) => {
      track.enabled = next
    })
    set({ micOn: next })
  },
}))
