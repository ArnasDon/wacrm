export type CallPeerState =
  | 'idle' | 'requesting_media' | 'gathering_ice' | 'answering' | 'pre_accepted'
  | 'connecting' | 'connected' | 'ended' | 'failed'

export interface CallPeerOptions {
  callSessionId: string
  offerSdp: string
  skipTranscription?: boolean
  iceServers?: RTCIceServer[]
  onStateChange?: (state: CallPeerState, error?: string) => void
  onRemoteTrack?: (track: MediaStreamTrack, stream: MediaStream) => void
}

function iceServers(custom?: RTCIceServer[]): RTCIceServer[] {
  if (custom?.length) return custom
  return [{ urls: 'stun:stun.l.google.com:19302' }, { urls: 'stun:stun1.l.google.com:19302' }]
}

export class CallPeerSession {
  private pc: RTCPeerConnection | null = null
  private stream: MediaStream | null = null
  private state: CallPeerState = 'idle'
  private muted = false
  private disposed = false
  private claimed = false
  private connectTimer?: ReturnType<typeof setTimeout>
  private remoteAttached = false
  private outgoing = false
  private pickedUp = false

  constructor(private readonly options: CallPeerOptions) {}

  getState(): CallPeerState {
    return this.state
  }

  private setState(state: CallPeerState, error?: string) {
    this.state = state
    this.options.onStateChange?.(state, error)
  }

  private async openMicrophone() {
    this.setState('requesting_media')
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
    if (this.disposed) {
      stream.getTracks().forEach((track) => track.stop())
      throw new Error('call_unavailable')
    }
    this.stream = stream
    return stream
  }

  private createConnection(stream: MediaStream) {
    const pc = new RTCPeerConnection({ iceServers: iceServers(this.options.iceServers) })
    this.pc = pc
    for (const track of stream.getTracks()) {
      track.enabled = false
      pc.addTrack(track, stream)
    }
    pc.ontrack = (event) => this.options.onRemoteTrack?.(event.track, event.streams[0] ?? new MediaStream([event.track]))
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'connected' && this.state === 'pre_accepted') void this.confirmMedia()
      if (pc.connectionState === 'failed') this.fail('connection_failed')
    }
    return pc
  }

  async answer(): Promise<boolean> {
    try {
      const stream = await this.openMicrophone()
      // Win the call before negotiating: the same offer reached every phone that
      // rang, and a second negotiation can take the audio from the winner.
      const claim = await this.post('claim', { skipTranscription: this.options.skipTranscription })
      if (!claim.ok) {
        this.fail(claim.status === 409 ? 'call_unavailable' : 'connection_failed')
        return false
      }
      this.claimed = true
      if (this.disposed) throw new Error('call_unavailable')
      const pc = this.createConnection(stream)
      await pc.setRemoteDescription({ type: 'offer', sdp: this.options.offerSdp })
      this.setState('gathering_ice')
      await pc.setLocalDescription(await pc.createAnswer())
      const sdp = await this.gather(pc)

      this.setState('answering')
      const result = await this.post('answer', { userSdp: sdp })
      if (!result.ok) {
        this.fail(result.status === 409 ? 'call_unavailable' : 'connection_failed')
        return false
      }
      return await this.awaitMedia(pc)
    } catch {
      // Hung up while the call was being claimed.
      if (this.disposed && this.claimed) void this.post('hangup').catch(() => {})
      if (!this.disposed) this.fail(this.state === 'requesting_media' ? 'microphone_denied' : 'connection_failed')
      return false
    }
  }

  async dial(conversationId: string): Promise<boolean> {
    this.outgoing = true
    try {
      const pc = this.createConnection(await this.openMicrophone())
      this.setState('gathering_ice')
      await pc.setLocalDescription(await pc.createOffer())
      const sdp = await this.gather(pc)
      this.setState('answering')
      const result = await fetch('/api/calls/outbound', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ conversationId, id: this.options.callSessionId, sdp,
          skipTranscription: this.options.skipTranscription }),
      })
      if (!result.ok) {
        const body = await result.json().catch(() => null)
        this.fail(body?.code === 'call_permission_required' ? body.code : 'connection_failed')
        return false
      }
      this.claimed = true
      return await this.awaitMedia(pc, 120_000)
    } catch {
      if (!this.disposed) this.fail(this.state === 'requesting_media' ? 'microphone_denied' : 'connection_failed')
      return false
    }
  }

  async setOutgoingAnswer(sdp: string) {
    if (!this.pc || this.remoteAttached || this.disposed) return
    this.remoteAttached = true
    try {
      await this.pc.setRemoteDescription({ type: 'answer', sdp })
    } catch {
      this.fail('connection_failed')
    }
  }

  /**
   * The customer picked up. Media can connect while their phone is still
   * ringing: until this arrives the microphone stays closed and the call is
   * not shown as established.
   */
  async setPickedUp() {
    if (this.pickedUp || this.disposed) return
    this.pickedUp = true
    if (this.pc?.connectionState === 'connected') await this.confirmMedia()
  }

  private async awaitMedia(pc: RTCPeerConnection, timeout = 17_000) {
    if (this.disposed) {
      void this.post('hangup').catch(() => {})
      return false
    }
    this.setState('pre_accepted')
    this.connectTimer = setTimeout(() => this.fail('connection_failed'), timeout)
    if (pc.connectionState === 'connected') await this.confirmMedia()
    return !this.disposed
  }

  private async confirmMedia() {
    if (this.state !== 'pre_accepted' || (this.outgoing && !this.pickedUp)) return
    this.setState('connecting')
    try {
      // For incoming calls, this is the step that makes Meta open the audio.
      if (!this.outgoing && !(await this.post('connected')).ok) throw new Error('Meta call could not be established')
      if (this.disposed) return
      clearTimeout(this.connectTimer)
      this.stream?.getAudioTracks().forEach((track) => { track.enabled = !this.muted })
      this.setState('connected')
    } catch {
      this.fail('connection_failed')
    }
  }

  private async gather(pc: RTCPeerConnection) {
    if (pc.iceGatheringState !== 'complete') {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, 3500)
        pc.onicegatheringstatechange = () => {
          if (pc.iceGatheringState === 'complete') {
            clearTimeout(timer)
            resolve()
          }
        }
      })
      pc.onicegatheringstatechange = null
    }
    const sdp = pc.localDescription?.sdp
    if (!sdp || this.disposed) throw new Error('No active local SDP')
    return sdp
  }

  private post(path: string, body?: object) {
    return fetch(`/api/calls/${this.options.callSessionId}/${path}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    })
  }

  toggleMute(): boolean {
    this.muted = !this.muted
    this.stream?.getAudioTracks().forEach((track) => { track.enabled = this.state === 'connected' && !this.muted })
    return this.muted
  }

  private fail(code: string) {
    if (this.disposed) return
    if (this.claimed) void this.post('hangup').catch(() => {})
    this.cleanup()
    this.setState('failed', code)
  }

  async hangup(): Promise<boolean> {
    this.cleanup()
    try {
      if (this.claimed && !(await this.post('hangup')).ok) {
        this.setState('failed', 'connection_failed')
        return false
      }
      this.setState('ended')
      return true
    } catch {
      this.setState('failed', 'connection_failed')
      return false
    }
  }

  cleanup() {
    this.disposed = true
    clearTimeout(this.connectTimer)
    this.stream?.getTracks().forEach((track) => track.stop())
    this.stream = null
    if (this.pc) {
      this.pc.onconnectionstatechange = null
      this.pc.onicegatheringstatechange = null
      this.pc.ontrack = null
      this.pc.close()
      this.pc = null
    }
  }
}
