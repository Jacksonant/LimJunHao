/**
 * An <audio> element that doesn't download until it's needed.
 *
 * `new Audio(src)` starts fetching immediately, so every tank's engine,
 * cannon and machine-gun sounds (~0.5 MB, the engine twice) downloaded
 * on page load while the hero scene was still loading. Call `.load()`
 * when a match starts, or just `.play()`.
 */
export function lazyAudio(src: string, volume = 1): HTMLAudioElement {
  const audio = new Audio();
  audio.preload = 'none';
  audio.src = src;
  audio.volume = volume;
  return audio;
}
