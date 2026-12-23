<!-- The speed curve (user, 2026-12-23): the robot leans first, and its speed
     target follows along this curve (docs/implementation-plan.md §7.4). The
     controller's curves, over time and without a deadzone. -->
<script lang="ts">
  import Modal from "../../lib/ui/Modal.svelte";
  import CurveEdit from "../../lib/ui/CurveEdit.svelte";
  import { curveRoll, curveText, editing, seconds, setCurve, settings } from "../../lib/settings.svelte";
  import { log } from "../../lib/log.svelte";
  import type { SpeedCurve } from "../../lib/types";

  let { curve, onclose }: { curve: SpeedCurve; onclose: () => void } = $props();

  // The robot's echo lags behind a drag: leave it out until the finger is up
  const release = () => { if (editing.key === "curve") { editing.key = ""; log(`Speed curve ${curveText(curve)}`); } };
  const roll = $derived(Math.round(curveRoll(curve, settings.values.vMax ?? 0)));
</script>

<svelte:window onpointerup={release} onpointercancel={release} />

<Modal title="Speed curve" wide done onclose={() => { release(); onclose(); }}>
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div onpointerdown={() => (editing.key = "curve")}>
    <CurveEdit fixed curve={{ dz: 0, ex: curve.ex, adv: curve.adv, pts: curve.pts }}
               onchange={(c) => setCurve({ ...curve, ex: c.ex, adv: !!c.adv, pts: c.pts ?? [] })}
               time={{ value: curve.t, min: 0.05, max: 0.6, step: 0.01, text: seconds, onchange: (t) => setCurve({ ...curve, t }) }}
               axis={["0 s", "Time", seconds(curve.t)]}>
      <p class="muted small">Stops about {roll} cm further on from top speed.</p>
    </CurveEdit>
  </div>
</Modal>

<style>
  p { margin: 12px 0 0; text-wrap: balance; }
</style>
