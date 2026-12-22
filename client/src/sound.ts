import { ref } from "vue";
import countdownUrl from "../assets/3s_countdown.mp3";
import openUrl from "../assets/open.mp3";

const files = { countdown: countdownUrl, open: openUrl };
type Cue = keyof typeof files;
/** 手机和桌面共用铃铛设置。保留已保存的静音选择。 */
export const sound = ref(localStorage.getItem("cq3d-draw-sound") !== "off");
let audio: AudioContext | undefined;
const buffers = new Map<Cue, Promise<AudioBuffer>>();
let playing: AudioBufferSourceNode | undefined,
  generation = 0;

/** 第一次交互时解锁音频，并预解码两个文件，避免每一期重新下载。 */
export function enableAudio() {
  if (!sound.value || !window.AudioContext) return;
  try {
    const ctx = (audio ??= new AudioContext());
    if (ctx.state === "suspended") void ctx.resume().catch(() => {});
    for (const cue of ["countdown", "open"] as const) {
      if (buffers.has(cue)) continue;
      const decoded = fetch(files[cue])
        .then((r) => r.arrayBuffer())
        .then((data) => ctx.decodeAudioData(data));
      buffers.set(cue, decoded);
      void decoded.catch(() => buffers.delete(cue));
    }
  } catch {
    // 不支持音频的设备仍可正常显示倒计时。
  }
}

/** 静音和换房时中止当前声音，同时取消尚未完成的解码回调。 */
export function stopAudio() {
  generation++;
  playing?.stop();
  playing = undefined;
}

/** 迟入房间时从倒计时对应位置开始，过期提示不补播。 */
export async function playCue(cue: Cue, offset = 0) {
  if (!sound.value || document.hidden || !audio || audio.state !== "running")
    return;
  const pending = buffers.get(cue);
  if (!pending) return;
  stopAudio();
  const version = generation,
    start = Date.now();
  try {
    const buffer = await pending;
    const elapsed = offset + Date.now() - start;
    if (
      generation !== version ||
      document.hidden ||
      !sound.value ||
      elapsed >= (cue === "countdown" ? 3000 : buffer.duration * 1000)
    )
      return;
    const source = audio.createBufferSource();
    source.buffer = buffer;
    source.connect(audio.destination);
    playing = source;
    source.onended = () => {
      source.disconnect();
      if (playing === source) playing = undefined;
    };
    source.start(0, Math.max(0, elapsed) / 1000);
  } catch {
    // 资源或播放设备异常不影响房间推送。
  }
}
