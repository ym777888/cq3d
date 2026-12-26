import {
  provide,
  inject,
  onMounted,
  ref,
  shallowRef,
  watch,
  type InjectionKey,
  type Ref,
} from "vue";
import { followRoom, type Snapshot } from "./live-room";
import { clock, store, tick } from "./store";
import { enableAudio, playCue, stopAudio } from "./sound";
import { roomCues } from "./room-cues";

const room: InjectionKey<{
  snapshot: Ref<Snapshot | undefined>;
  error: Ref<string>;
}> = Symbol("game-room");

/** 聊天版和点击版共用一份房间快照，切换布局不重订阅或重复播放。 */
export function provideGameFeed(activeGame: () => string) {
  const snapshot = shallowRef<Snapshot>(),
    error = ref("");
  provide(room, { snapshot, error });
  onMounted(() =>
    watch(
      activeGame,
      (game, _, cleanup) => {
        snapshot.value = undefined;
        error.value = "";
        if (!game) return;
        enableAudio();
        const cues = roomCues(() => Date.now() + clock.offset, playCue);
        let lastDraws = "";
        const leave = followRoom(
          game,
          (next, serverTime) => {
            if (serverTime !== undefined) {
              clock.offset = serverTime - Date.now();
              tick();
            }
            if (next.messages !== snapshot.value?.messages) {
              const draws = next.messages
                .filter((m) => m.type === "draw" && m.nums)
                .map((m) => ({
                  game,
                  period: String(m.period),
                  digits: m.nums!.join(""),
                  time: new Date(m.at + 28800000)
                    .toISOString()
                    .slice(0, 19)
                    .replace("T", " ")
                    .replaceAll("-", "/"),
                }));
              // 聊天消息不应反复重建走势图。只在开奖内容变化时更新，保留账户快照已有深度和 90 期走势。
              const signature = JSON.stringify(draws);
              if (draws.length && signature !== lastDraws) {
                const previous = store.draws.filter((d) => d.game === game);
                const incoming = new Set(draws.map((d) => d.period));
                const recent = [
                  ...draws.reverse(),
                  ...previous.filter((d) => !incoming.has(d.period)),
                ];
                store.draws = [
                  ...recent.slice(0, Math.max(90, previous.length)),
                  ...store.draws.filter((d) => d.game !== game),
                ];
              }
              lastDraws = signature;
            }
            snapshot.value = next;
            cues.update(next);
          },
          (text) => {
            error.value = text;
            if (text) cues.cancel();
          },
        );
        cleanup(() => {
          leave();
          cues.cancel();
          stopAudio();
        });
      },
      { immediate: true },
    ),
  );
}

/** 获取当前游戏唯一的实时订阅。 */
export function useGameFeed() {
  return inject(room)!;
}
