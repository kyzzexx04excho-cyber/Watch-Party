import React, { useEffect, useRef } from 'react'
import { Mic, MicOff, VideoOff } from 'lucide-react'
import { useLocalMediaStore } from '../state/useLocalMediaStore'
import { useSocialStore } from '../state/useSocialStore'

export const LocalVideoPreview: React.FC = () => {
  const { stream, cameraOn, micOn } = useLocalMediaStore()
  const { participants, selfParticipantId, selfRole } = useSocialStore()
  const videoRef = useRef<HTMLVideoElement>(null)

  useEffect(() => {
    const video = videoRef.current
    if (!video) return
    video.srcObject = stream
    if (stream) void video.play().catch(() => {})
    return () => {
      video.srcObject = null
    }
  }, [stream])

  if (!stream) return null

  const self = participants.find((participant) => participant.participantId === selfParticipantId)
  const displayName = self?.displayName || 'Anda'
  const hasCamera = stream.getVideoTracks().length > 0

  return (
    <div className="relative flex flex-col items-center justify-center bg-[#14161f] rounded-xl border border-[#202432] aspect-video overflow-hidden">
      <video
        ref={videoRef}
        autoPlay
        playsInline
        muted
        className={`w-full h-full object-cover -scale-x-100 ${!cameraOn ? 'hidden' : ''}`}
      />
      {!cameraOn && (
        <div className="absolute inset-0 flex flex-col items-center justify-center text-gray-400 text-xs gap-1">
          <VideoOff className="w-6 h-6" />
          <span>{hasCamera ? 'Kamera mati' : 'Kamera tidak tersedia'}</span>
        </div>
      )}
      <div className="absolute bottom-2 left-2 flex items-center gap-1.5 max-w-[75%]">
        <span className="px-2 py-0.5 rounded bg-black/60 text-[10px] text-gray-200 border border-white/10 truncate">
          {displayName} (Anda)
        </span>
        {selfRole === 'host' && (
          <span className="px-1.5 py-0.5 rounded bg-amber-500/20 text-[9px] text-amber-200 border border-amber-500/30">
            Host
          </span>
        )}
      </div>
      <span className="absolute top-2 right-2 p-1 rounded-full bg-black/60 text-gray-200 border border-white/10">
        {micOn ? <Mic className="w-3 h-3" /> : <MicOff className="w-3 h-3 text-rose-300" />}
      </span>
    </div>
  )
}
