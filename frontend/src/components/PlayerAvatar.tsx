import { useLayoutEffect, useRef, useState } from 'react'

interface PlayerAvatarProps {
  src?: string | null
  name: string
  size?: 'sm' | 'lg'
  shape?: 'rounded' | 'circle'
  className?: string
}

const SIZE_CLASSES: Record<NonNullable<PlayerAvatarProps['size']>, string> = {
  sm: 'h-10 w-10',
  lg: 'h-24 w-20',
}

const INITIALS_TEXT_CLASSES: Record<
  NonNullable<PlayerAvatarProps['size']>,
  string
> = {
  sm: 'text-xs',
  lg: 'text-sm',
}

const SHAPE_CLASSES: Record<NonNullable<PlayerAvatarProps['shape']>, string> = {
  rounded: 'rounded',
  circle: 'rounded-full',
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) {
    return '?'
  }
  if (parts.length === 1) {
    return parts[0].slice(0, 2).toUpperCase()
  }
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase()
}

export function PlayerAvatar({
  src,
  name,
  size = 'lg',
  shape = 'rounded',
  className,
}: PlayerAvatarProps) {
  const resolvedSrc = src?.trim() || null
  const [loadedSrc, setLoadedSrc] = useState<string | null>(null)
  const [failedSrc, setFailedSrc] = useState<string | null>(null)
  const imgRef = useRef<HTMLImageElement | null>(null)

  const hasError = !resolvedSrc || failedSrc === resolvedSrc
  const isLoaded =
    resolvedSrc !== null && !hasError && loadedSrc === resolvedSrc

  useLayoutEffect(() => {
    const img = imgRef.current
    if (!resolvedSrc || !img) {
      return
    }
    if (img.complete && img.naturalWidth > 0) {
      setLoadedSrc(resolvedSrc)
    }
  }, [resolvedSrc])

  const containerClassName = [
    'relative inline-flex shrink-0 items-center justify-center overflow-hidden border border-neutral-300 bg-neutral-100',
    SIZE_CLASSES[size],
    SHAPE_CLASSES[shape],
    className,
  ]
    .filter(Boolean)
    .join(' ')

  if (resolvedSrc && !hasError) {
    return (
      <div className={containerClassName}>
        {!isLoaded ? (
          <div
            aria-hidden="true"
            className="absolute inset-0 animate-pulse bg-neutral-200"
          />
        ) : null}
        <img
          key={resolvedSrc}
          ref={imgRef}
          src={resolvedSrc}
          alt={name}
          referrerPolicy="no-referrer"
          loading="lazy"
          decoding="async"
          width={size === 'sm' ? 40 : 80}
          height={size === 'sm' ? 40 : 96}
          onLoad={() => setLoadedSrc(resolvedSrc)}
          onError={() => setFailedSrc(resolvedSrc)}
          className={`h-full w-full transition-opacity duration-150 ${
            size === 'sm' ? 'object-cover object-center' : 'object-contain'
          } ${isLoaded ? 'opacity-100' : 'opacity-0'}`}
        />
      </div>
    )
  }

  return (
    <div role="img" aria-label={name} className={containerClassName}>
      <span
        className={`font-bold text-neutral-600 select-none ${INITIALS_TEXT_CLASSES[size]}`}
      >
        {getInitials(name)}
      </span>
    </div>
  )
}
