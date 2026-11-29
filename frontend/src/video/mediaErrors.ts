export function mapMediaDeviceError(err: unknown, deviceLabel: string): string {
  const name =
    typeof err === 'object' && err !== null && 'name' in err
      ? String((err as { name: unknown }).name)
      : ''

  switch (name) {
    case 'NotAllowedError':
    case 'PermissionDeniedError':
      return `Izin ${deviceLabel} ditolak oleh browser.`
    case 'NotFoundError':
    case 'DevicesNotFoundError':
      return `Perangkat ${deviceLabel} tidak ditemukan.`
    case 'NotReadableError':
    case 'TrackStartError':
      return `Perangkat ${deviceLabel} sedang dipakai aplikasi lain.`
    case 'OverconstrainedError':
      return `Perangkat ${deviceLabel} tidak mendukung pengaturan yang diminta.`
    case 'SecurityError':
      return `Akses ${deviceLabel} diblokir oleh browser.`
    case 'AbortError':
      return `Akses ${deviceLabel} dibatalkan.`
    default:
      return `Gagal mengakses ${deviceLabel}.`
  }
}
