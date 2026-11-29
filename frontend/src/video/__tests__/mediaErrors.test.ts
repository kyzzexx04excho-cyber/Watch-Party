import { describe, expect, it } from 'vitest'
import { mapMediaDeviceError } from '../mediaErrors'

function namedError(name: string): Error {
  const error = new Error(name)
  error.name = name
  return error
}

describe('mapMediaDeviceError', () => {
  it('maps permission and missing-device errors', () => {
    expect(mapMediaDeviceError(namedError('NotAllowedError'), 'kamera')).toContain('Izin kamera ditolak')
    expect(mapMediaDeviceError(namedError('NotFoundError'), 'mikrofon')).toContain(
      'Perangkat mikrofon tidak ditemukan',
    )
  })

  it('maps busy and unsupported-constraint errors', () => {
    expect(mapMediaDeviceError(namedError('NotReadableError'), 'kamera')).toContain(
      'sedang dipakai aplikasi lain',
    )
    expect(mapMediaDeviceError(namedError('OverconstrainedError'), 'kamera')).toContain(
      'tidak mendukung pengaturan',
    )
  })

  it('falls back to a safe message for unknown errors', () => {
    expect(mapMediaDeviceError(new Error('boom'), 'kamera/mikrofon')).toBe(
      'Gagal mengakses kamera/mikrofon.',
    )
  })
})
