// Passes microphone sound to the page in tenth-of-a-second pieces.
class Mic extends AudioWorkletProcessor {
  constructor() { super(); this.buf = new Float32Array(1600); this.n = 0; }
  process(inputs) {
    const ch = inputs[0][0];
    if (ch) for (const v of ch) {
      this.buf[this.n++] = v;
      if (this.n === 1600) { this.port.postMessage(this.buf); this.buf = new Float32Array(1600); this.n = 0; }
    }
    return true;
  }
}
registerProcessor('mic', Mic);
