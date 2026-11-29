import React, { useState } from 'react'
import { Camera, CameraOff, Mic, MicOff, Smile } from 'lucide-react'
import { useLiveKitStore } from '../state/useLiveKitStore'
import { useLocalMediaStore } from '../state/useLocalMediaStore'

interface MediaControlsProps {
  onToggleReactionPicker?: () => void
  variant?: 'floating' | 'inline'
}

export const MediaControls: React.FC<MediaControlsProps> = ({
  onToggleReactionPicker,
  variant = 'floating',
}) => {
  const { isConnected, isCameraEnabled, isMicEnabled, toggleCamera, toggleMicrophone } =
    useLiveKitStore()
  const local = useLocalMediaStore()
  const [busy, setBusy] = useState(false)

  const localMode = !isConnected
  const cameraEnabled = localMode ? local.cameraOn : isCameraEnabled
  const micEnabled = localMode ? local.micOn : isMicEnabled
  const canToggleCamera = !localMode || !local.stream || local.stream.getVideoTracks().length > 0
  const canToggleMic = !localMode || !local.stream || local.stream.getAudioTracks().length > 0

  const handleCamera = async () => {
    if (busy || !canToggleCamera) return
    setBusy(true)
    try {
      if (localMode) {
        if (!local.stream) await local.start()
        else local.toggleCamera()
      } else {
        await toggleCamera()
      }
    } finally {
      setBusy(false)
    }
  }

  const handleMic = async () => {
    if (busy || !canToggleMic) return
    setBusy(true)
    try {
      if (localMode) {
        if (!local.stream) await local.start()
        else local.toggleMic()
      } else {
        await toggleMicrophone()
      }
    } finally {
      setBusy(false)
    }
  }

  const micTitle = localMode
    ? micEnabled
      ? 'Matikan mikrofon lokal'
      : 'Nyalakan mikrofon lokal'
    : micEnabled
      ? 'Mute Mikrofon'
      : 'Nyalakan Mikrofon'

  const cameraTitle = localMode
    ? cameraEnabled
      ? 'Matikan kamera lokal'
      : 'Nyalakan kamera lokal'
    : cameraEnabled
      ? 'Matikan Kamera'
      : 'Nyalakan Kamera'

  if (variant === 'inline') {
    return (
      <div className="flex items-center gap-1.5 sm:gap-2">
        <button
          onClick={handleMic}
          disabled={busy || !canToggleMic}
          className={`flex items-center gap-1.5 px-2.5 sm:px-3 py-1 rounded-full text-xs font-medium transition-all border ${
            micEnabled
              ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40 cursor-pointer'
              : 'bg-rose-500/10 text-rose-300 border-rose-500/30 cursor-pointer'
          } disabled:opacity-50 disabled:cursor-wait`}
          title={micTitle}
        >
          {micEnabled ? <Mic className="w-3.5 h-3.5" /> : <MicOff className="w-3.5 h-3.5" />}
          <span className="hidden sm:inline">{micEnabled ? 'Mikrofon aktif' : 'Mikrofon mati'}</span>
          <span className="sm:hidden">{micEnabled ? 'Mic' : 'Mute'}</span>
        </button>

        <button
          onClick={handleCamera}
          disabled={busy || !canToggleCamera}
          className={`flex items-center gap-1.5 px-2.5 sm:px-3 py-1 rounded-full text-xs font-medium transition-all border ${
            cameraEnabled
              ? 'bg-purple-600 text-white border-purple-500 cursor-pointer'
              : 'bg-[#151720] text-gray-300 border-[#252838] hover:border-gray-600 cursor-pointer'
          } disabled:opacity-50 disabled:cursor-wait`}
          title={cameraTitle}
        >
          {cameraEnabled ? <Camera className="w-3.5 h-3.5" /> : <CameraOff className="w-3.5 h-3.5" />}
          <span className="hidden sm:inline">{cameraEnabled ? 'Kamera aktif' : 'Kamera mati'}</span>
          <span className="sm:hidden">{cameraEnabled ? 'Kamera' : 'Off'}</span>
        </button>
      </div>
    )
  }

  return (
    <div className="flex items-center justify-center gap-3 py-2 px-4 bg-gray-900/90 backdrop-blur-md rounded-2xl border border-gray-800 shadow-xl">
      {/* Mic toggle */}
      <button
        onClick={handleMic}
        disabled={busy || !canToggleMic}
        className={`flex items-center justify-center w-11 h-11 rounded-full transition-all duration-200 cursor-pointer ${
          micEnabled
            ? 'bg-emerald-500 hover:bg-emerald-600 text-white shadow-emerald-500/20 shadow-lg'
            : 'bg-gray-800 hover:bg-gray-700 text-rose-400 border border-rose-500/30'
        } disabled:opacity-40 disabled:cursor-not-allowed`}
        title={micTitle}
      >
        {micEnabled ? <Mic className="w-5 h-5" /> : <MicOff className="w-5 h-5" />}
      </button>

      {/* Camera toggle */}
      <button
        onClick={handleCamera}
        disabled={busy || !canToggleCamera}
        className={`flex items-center justify-center w-11 h-11 rounded-full transition-all duration-200 cursor-pointer ${
          cameraEnabled
            ? 'bg-purple-600 hover:bg-purple-700 text-white shadow-purple-500/20 shadow-lg'
            : 'bg-gray-800 hover:bg-gray-700 text-rose-400 border border-rose-500/30'
        } disabled:opacity-40 disabled:cursor-not-allowed`}
        title={cameraTitle}
      >
        {cameraEnabled ? <Camera className="w-5 h-5" /> : <CameraOff className="w-5 h-5" />}
      </button>

      {/* Reaction picker toggle */}
      {onToggleReactionPicker && (
        <button
          onClick={onToggleReactionPicker}
          className="flex items-center justify-center w-11 h-11 rounded-full bg-gray-800 hover:bg-gray-700 text-amber-400 border border-amber-500/20 transition-all duration-200 cursor-pointer"
          title="Kirim Reaksi"
        >
          <Smile className="w-5 h-5" />
        </button>
      )}
    </div>
  )
}
