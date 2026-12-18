// Voice, camera and screen sharing on the LiveKit media server.
import { Room, RoomEvent, Track, ConnectionQuality, VideoPresets } from 'livekit-client';

export const userIdOf = (identity) => Number(String(identity || '').replace(/^u/, '')) || 0;

export class Voice {
  /** cb: {speakers(Set<number>), tiles(Array), quality(string), disconnected(reason), error(msg)} */
  constructor(cb) {
    this.cb = cb; this.room = null; this.roomId = null;
    this.tiles = []; this.volume = 1; this.deafened = false; this.userVol = {};
    this.audioBox = document.createElement('div'); this.audioBox.style.display = 'none'; document.body.append(this.audioBox);
    this.lastStats = null;
  }
  get connected() { return !!this.room && this.room.state === 'connected'; }

  async join({ url, token, roomId, capture, inputDeviceId, outputDeviceId }) {
    await this.leave();
    const room = new Room({ adaptiveStream: true, dynacast: true, stopLocalTrackOnUnpublish: true,
      audioCaptureDefaults: { echoCancellation: capture.echoCancellation, noiseSuppression: capture.noiseSuppression, autoGainControl: capture.autoGainControl, deviceId: inputDeviceId || undefined } });
    this.room = room; this.roomId = roomId; this.tiles = []; this.lastStats = null;
    room.on(RoomEvent.TrackSubscribed, (track, pub, participant) => this.onTrack(track, pub, participant, true));
    room.on(RoomEvent.TrackUnsubscribed, (track, pub, participant) => this.onTrack(track, pub, participant, false));
    room.on(RoomEvent.LocalTrackPublished, (pub) => this.onLocal(pub, true));
    room.on(RoomEvent.LocalTrackUnpublished, (pub) => this.onLocal(pub, false));
    room.on(RoomEvent.ActiveSpeakersChanged, (speakers) => this.cb.speakers?.(new Set(speakers.map((s) => userIdOf(s.identity)))));
    room.on(RoomEvent.ConnectionQualityChanged, (q, p) => { if (p.isLocal) this.cb.quality?.(q === ConnectionQuality.Excellent ? 'excellent' : q === ConnectionQuality.Good ? 'good' : q === ConnectionQuality.Poor ? 'poor' : 'lost'); });
    room.on(RoomEvent.Disconnected, (reason) => { if (this.room === room) { this.cleanup(); this.cb.disconnected?.(reason); } });
    room.on(RoomEvent.MediaDevicesError, (e) => this.cb.error?.(String(e && e.message || e)));
    await room.connect(url, token, { autoSubscribe: true });
    if (outputDeviceId) { try { await room.switchActiveDevice('audiooutput', outputDeviceId); } catch { /* unsupported */ } }
    try { await room.startAudio(); } catch { /* needs a gesture, join is one */ }
    return room;
  }

  async publishMic(on) {
    if (!this.connected) return false;
    try { await this.room.localParticipant.setMicrophoneEnabled(on); return true; }
    catch (e) { this.cb.error?.(String(e && e.message || e)); return false; }
  }

  setDeafen(on) { this.deafened = on; this.audioBox.querySelectorAll('audio,video').forEach((el) => { el.muted = on; }); }
  /** Volume of one speaker (0..1), only for this listener. */
  setUserVolume(userId, v) { this.userVol[userId] = v; this.applyVolumes(); }
  loadUserVolumes(map) { this.userVol = { ...(map || {}) }; this.applyVolumes(); }
  applyVolumes() { this.audioBox.querySelectorAll('audio').forEach((el) => { el.volume = this.volumeFor(userIdOf(el.dataset.identity)); }); }
  volumeFor(userId) { const own = this.userVol[userId]; return Math.max(0, Math.min(1, this.volume) * (own == null ? 1 : own)); }
  setVolume(v) { this.volume = v; this.applyVolumes(); }
  async setOutput(id) { if (this.room) { try { await this.room.switchActiveDevice('audiooutput', id); } catch { /* ignore */ } } }
  async setInput(id) { if (this.room) { try { await this.room.switchActiveDevice('audioinput', id); } catch { /* ignore */ } } }

  async setScreen(on, { audio = false } = {}) {
    if (!this.connected) return false;
    await this.room.localParticipant.setScreenShareEnabled(on, on ? { audio, resolution: { width: 1920, height: 1080, frameRate: 30 }, contentHint: 'detail' } : undefined,
      on ? { videoCodec: 'vp8', screenShareEncoding: { maxBitrate: 4_000_000, maxFramerate: 30 }, degradationPreference: 'maintain-resolution' } : undefined);
    return true;
  }
  async setCamera(on, deviceId) {
    if (!this.connected) return false;
    await this.room.localParticipant.setCameraEnabled(on, on ? { deviceId: deviceId || undefined, resolution: VideoPresets.h720.resolution } : undefined,
      on ? { videoCodec: 'vp8', videoEncoding: { maxBitrate: 1_500_000, maxFramerate: 30 } } : undefined);
    return true;
  }
  isSharing(source) { return !!this.room?.localParticipant.getTrackPublication(source)?.track; }

  onTrack(track, pub, participant, added) {
    if (track.kind === Track.Kind.Audio) {
      if (added) {
        const el = track.attach(); el.dataset.identity = participant.identity;
        el.volume = this.volumeFor(userIdOf(participant.identity)); el.muted = this.deafened;
        this.audioBox.append(el);
      } else { track.detach().forEach((el) => el.remove()); }
      return;
    }
    const kind = pub.source === Track.Source.ScreenShare ? 'screen' : 'camera';
    this.tiles = this.tiles.filter((x) => x.id !== pub.trackSid);
    if (added) this.tiles.push({ id: pub.trackSid, kind, userId: userIdOf(participant.identity), track, local: false });
    this.cb.tiles?.(this.tiles.slice());
  }

  onLocal(pub, added) {
    const track = pub.track;
    if (!track || track.kind !== Track.Kind.Video) return;
    const kind = pub.source === Track.Source.ScreenShare ? 'screen' : 'camera';
    this.tiles = this.tiles.filter((x) => x.id !== pub.trackSid);
    if (added) this.tiles.push({ id: pub.trackSid, kind, userId: userIdOf(this.room.localParticipant.identity), track, local: true });
    this.cb.tiles?.(this.tiles.slice());
  }

  /** Packet loss in percent over the last interval, or null. */
  async stats() {
    if (!this.connected) return null;
    let lost = 0, recv = 0, any = false;
    for (const p of this.room.remoteParticipants.values()) {
      for (const pub of p.audioTrackPublications.values()) {
        const track = pub.track; if (!track || !track.getRTCStatsReport) continue;
        try {
          const report = await track.getRTCStatsReport();
          report?.forEach((r) => { if (r.type === 'inbound-rtp' && r.kind === 'audio') { lost += r.packetsLost || 0; recv += r.packetsReceived || 0; any = true; } });
        } catch { /* ignore */ }
      }
    }
    if (!any) return null;
    const prev = this.lastStats; this.lastStats = { lost, recv };
    if (!prev) return 0;
    const dl = Math.max(0, lost - prev.lost), dr = Math.max(0, recv - prev.recv);
    return dl + dr === 0 ? 0 : (100 * dl) / (dl + dr);
  }

  cleanup() {
    this.audioBox.replaceChildren(); this.tiles = []; this.room = null; this.roomId = null; this.lastStats = null;
    this.cb.tiles?.([]); this.cb.speakers?.(new Set());
  }
  async leave() {
    const room = this.room;
    if (!room) return;
    this.cleanup();
    try { await room.disconnect(true); } catch { /* already gone */ }
  }
}
