(function (root) {
  function stretchSamples(input, sampleRate, rate) {
    const output = new Float32Array(Math.max(1, Math.round(input.length / rate)));
    const frame = Math.min(input.length, Math.round(sampleRate * 0.04));
    const overlap = Math.min(frame - 1, Math.round(frame * 0.4));
    if (frame < 2 || output.length <= frame) {
      output.set(input.subarray(0, output.length));
      return output;
    }

    const search = Math.round(sampleRate * 0.01);
    const stride = Math.max(1, Math.round(sampleRate / 8000));
    const lastStart = input.length - frame;
    output.set(input.subarray(0, frame));

    // Overlap waveform segments at matching phases. Their local sample rate
    // stays fixed while the input advances faster than the playback timeline.
    for (let offset = frame - overlap; offset + overlap < output.length; offset += frame - overlap) {
      const nominal = Math.min(lastStart, Math.round(offset * rate));
      const lower = Math.max(0, nominal - search);
      const upper = Math.min(lastStart, nominal + search);
      let best = nominal;
      let bestScore = -Infinity;
      let energy = 0;
      for (let i = 0; i < overlap; i += stride) energy += output[offset + i] ** 2;
      function compare(candidate) {
        let cross = 0;
        let candidateEnergy = 0;
        for (let i = 0; i < overlap; i += stride) {
          const value = input[candidate + i];
          cross += output[offset + i] * value;
          candidateEnergy += value * value;
        }
        const score = cross / Math.sqrt(energy * candidateEnergy + 1e-12)
          - 0.01 * Math.abs(candidate - nominal) / Math.max(1, search);
        if (score > bestScore) {
          best = candidate;
          bestScore = score;
        }
      }
      if (energy > 1e-8) {
        compare(nominal);
        for (let candidate = lower; candidate <= upper; candidate += stride) compare(candidate);
        const coarse = best;
        for (let candidate = Math.max(lower, coarse - stride + 1); candidate <= Math.min(upper, coarse + stride - 1); candidate++) {
          compare(candidate);
        }
      }
      for (let i = 0; i < overlap; i++) {
        const mix = (i + 1) / (overlap + 1);
        output[offset + i] += mix * (input[best + i] - output[offset + i]);
      }
      output.set(input.subarray(best + overlap, best + Math.min(frame, output.length - offset)), offset + overlap);
    }
    return output;
  }

  function stretchBuffer(context, buffer, rate) {
    if (rate === 1) return buffer;
    const stretched = context.createBuffer(buffer.numberOfChannels,
      Math.max(1, Math.round(buffer.length / rate)), buffer.sampleRate);
    for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
      stretched.copyToChannel(stretchSamples(buffer.getChannelData(channel), buffer.sampleRate, rate), channel);
    }
    return stretched;
  }

  root.ATO_STORY_DEVICE_DSP = { stretchBuffer };
})(window);
