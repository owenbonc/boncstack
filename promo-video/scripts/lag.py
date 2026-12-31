"""How far the video's sound sits from the mix it was made from, measured on seconds 10 to 15. Fails above 10 ms."""
import subprocess
import sys

import numpy as np

SR = 48000


def read(path):
    raw = subprocess.run(["ffmpeg", "-v", "error", "-ss", "10", "-t", "5", "-i", path, "-ac", "1", "-ar", str(SR), "-f", "f32le", "-"], capture_output=True, check=True).stdout
    return np.frombuffer(raw, np.float32)


video, mix = read(sys.argv[1]), read(sys.argv[2])
if not np.any(video) or not np.any(mix):
    sys.exit("sound offset not measured: no sound between seconds 10 and 15")
n = 1 << 20
c = np.fft.irfft(np.fft.rfft(video, n) * np.conj(np.fft.rfft(mix, n)))
k = int(c.argmax())
ms = (k if k < n // 2 else k - n) / SR * 1000
print("sound offset ms", round(ms, 2))
sys.exit(abs(ms) > 10)
