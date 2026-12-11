import plopUrl from '../assets/audio/plop.wav';
import discoverUrl from '../assets/audio/discover.wav';
import knownUrl from '../assets/audio/known.wav';
import nudgeUrl from '../assets/audio/nudge.wav';
import milestoneUrl from '../assets/audio/milestone.wav';

export type SoundEffectId = 'plop' | 'discover' | 'known' | 'nudge' | 'milestone';

const SOUND_URLS: Record<SoundEffectId, string> = {
  plop: plopUrl,
  discover: discoverUrl,
  known: knownUrl,
  nudge: nudgeUrl,
  milestone: milestoneUrl,
};

/**
 * Local offline audio player using Vite-bundled WAV assets decoded through Web Audio API,
 * with a zero-dependency synthesized Web Audio fallback if decoding hasn't completed yet.
 */
export class AudioEngine {
  private ctx: AudioContext | null = null;
  private buffers = new Map<SoundEffectId, AudioBuffer>();
  private loading = false;
  public enabled = true;

  private ensureContext(): AudioContext | null {
    if (!this.enabled || typeof window === 'undefined') return null;
    if (!this.ctx) {
      const AC =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AC) return null;
      this.ctx = new AC();
      this.preloadBuffers();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  private preloadBuffers(): void {
    if (this.loading || !this.ctx) return;
    this.loading = true;
    const ctx = this.ctx;
    (Object.keys(SOUND_URLS) as SoundEffectId[]).forEach((id) => {
      fetch(SOUND_URLS[id])
        .then((r) => r.arrayBuffer())
        .then((arr) => ctx.decodeAudioData(arr))
        .then((buf) => {
          this.buffers.set(id, buf);
        })
        .catch(() => {
          // Synthesized fallback handles playback cleanly
        });
    });
  }

  play(id: SoundEffectId): void {
    const ctx = this.ensureContext();
    if (!ctx) return;

    const cached = this.buffers.get(id);
    if (cached) {
      const src = ctx.createBufferSource();
      src.buffer = cached;
      const gain = ctx.createGain();
      gain.gain.value = 0.7;
      src.connect(gain);
      gain.connect(ctx.destination);
      src.start();
      return;
    }

    this.playSynthFallback(ctx, id);
  }

  private playTone(
    ctx: AudioContext,
    freq: number,
    dur: number,
    type: OscillatorType = 'sine',
    vol = 0.08,
    delay = 0,
  ): void {
    const now = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(vol, now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + dur);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + dur + 0.02);
  }

  private playSynthFallback(ctx: AudioContext, id: SoundEffectId): void {
    switch (id) {
      case 'plop':
        this.playTone(ctx, 420, 0.11, 'sine', 0.07, 0);
        break;
      case 'discover':
        this.playTone(ctx, 523.25, 0.24, 'triangle', 0.09, 0.0);
        this.playTone(ctx, 659.25, 0.24, 'triangle', 0.09, 0.08);
        this.playTone(ctx, 783.99, 0.26, 'triangle', 0.09, 0.16);
        this.playTone(ctx, 1046.5, 0.42, 'sine', 0.1, 0.24);
        break;
      case 'known':
        this.playTone(ctx, 440, 0.16, 'sine', 0.06, 0.0);
        this.playTone(ctx, 587.33, 0.22, 'sine', 0.06, 0.07);
        break;
      case 'nudge':
        this.playTone(ctx, 230, 0.1, 'sine', 0.05, 0.0);
        this.playTone(ctx, 195, 0.11, 'sine', 0.04, 0.06);
        break;
      case 'milestone':
        [523.25, 659.25, 783.99, 1046.5, 987.77, 1046.5, 1318.5].forEach((n, i) =>
          this.playTone(ctx, n, 0.34, 'triangle', 0.09, i * 0.09),
        );
        break;
    }
  }
}
