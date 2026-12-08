// Temporary boot tracing, beside main.js's [boot] stamps: why the loader
// (index.html #first-light) can stand still while the page boots.
//
// The loader moves by transform and opacity alone, which the browser
// animates off the page's thread, so a busy page cannot stop it. What can is
// the GPU being busy: the browser draws every page through the same GPU
// process this app's pipelines are built in. So three readings, to tell
// the two apart:
//   1. when the GPU has caught up with everything asked of it before the
//      loop started (the pipelines), and again after the first frames;
//   2. the longest wait between two frames given to this page in its first
//      seconds (a stalled GPU shows here, with the page's thread free);
//   3. the tasks that held the page's own thread over 50 ms (a busy page
//      shows here).
// A long wait in 2 with nothing to match it in 3 is the GPU; matching
// entries in 3 are the page. Chrome reports 3; elsewhere it reads n/a.

const WATCH_MS = 6000;
const stamp = () => '+' + Math.round(performance.now()) + 'ms';

export function traceBoot(device) {
  if (typeof document === 'undefined' || typeof requestAnimationFrame !== 'function') return;
  const caughtUp = what => {
    try { device.queue.onSubmittedWorkDone().then(() => console.log('[boot] GPU caught up with ' + what + ' ' + stamp())); } catch (e) {}
  };
  caughtUp('everything asked before the loop started');
  document.addEventListener('first-light', () => {
    console.log('[boot] loader told to fade ' + stamp());
    caughtUp('the first frames');
  }, { once: true });

  // the page's own thread, held over 50 ms (buffered: from the page's start)
  const tasks = [];
  let tasksSeen = false;
  try {
    if ((PerformanceObserver.supportedEntryTypes || []).includes('longtask')) {
      new PerformanceObserver(list => { for (const e of list.getEntries()) tasks.push(e); }).observe({ type: 'longtask', buffered: true });
      tasksSeen = true;
    }
  } catch (e) {}

  // the frames this page is given
  const t0 = performance.now();
  let last = t0, frames = 0, worst = 0, worstAt = 0;
  const tick = t => {
    frames++;
    if (t - last > worst) { worst = t - last; worstAt = last; }
    last = t;
    if (t - t0 < WATCH_MS) { requestAnimationFrame(tick); return; }
    let total = 0, longest = null;
    for (const e of tasks) { total += e.duration; if (!longest || e.duration > longest.duration) longest = e; }
    console.log('[boot] the ' + (WATCH_MS / 1000) + ' s after the loop started: ' + frames + ' frames, longest wait between two ' +
      Math.round(worst) + 'ms (from +' + Math.round(worstAt) + 'ms)');
    console.log('[boot] page thread held over 50 ms since the page began: ' + (!tasksSeen ? 'n/a'
      : tasks.length + ' times, ' + Math.round(total) + 'ms in all' +
        (longest ? ', longest ' + Math.round(longest.duration) + 'ms (from +' + Math.round(longest.startTime) + 'ms)' : '')));
  };
  requestAnimationFrame(tick);
}
