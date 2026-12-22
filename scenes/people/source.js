// Where the People scene's picture comes from. The scene draws whatever
// source is set here; nothing else in it knows about cameras.
//
//   setPeopleSource(src)   the picture to draw, or null
//   peopleSource()         the one set now
//   videoSource(video, crop)    a <video> (the camera, or a received stream)
//   canvasSource(canvas, crop)  a canvas its owner draws into; owner calls bump()
//   openPeopleCamera()     opens the camera, plays it in a hidden <video>,
//                          and sets it as the source. Resolves { stream, video }.
//
// A source is { el, crop, width(), height(), seq() }. el is anything
// copyExternalImageToTexture takes; crop is [u0, v0, u1, v1], the part of
// el that is the picture (a received picture carries a stamp strip under
// it); seq() counts new frames, starting at 0 before the first one, so the
// scene copies a frame to the GPU once, when it is new, and measures motion
// between real camera frames rather than between screen refreshes.
//
// A page that sets its own source (playground/people.html) opens the camera
// once and shares it with whatever else needs it. With none set when the
// scene first draws (the app), the scene opens the camera itself.
//
// Nothing here saves or sends a picture anywhere.

export const FULL_CROP = Object.freeze([0, 0, 1, 1]);

let current = null;
export const peopleSource = () => current;
export function setPeopleSource(src) { current = src || null; }

export function videoSource(video, crop) {
  let seq = 0;
  const hasRvfc = typeof video.requestVideoFrameCallback === 'function';
  if (hasRvfc) {
    const tick = () => { seq++; video.requestVideoFrameCallback(tick); };
    video.requestVideoFrameCallback(tick);
  }
  let lastT = -1;
  return {
    el: video,
    crop: crop || FULL_CROP,
    width: () => video.videoWidth || 0,
    height: () => video.videoHeight || 0,
    // without requestVideoFrameCallback: a new frame is a moved clock
    seq: hasRvfc ? () => seq : () => {
      if (video.readyState >= 2 && video.currentTime !== lastT) { lastT = video.currentTime; seq++; }
      return seq;
    }
  };
}

export function canvasSource(canvas, crop) {
  let seq = 0;
  return {
    el: canvas,
    crop: crop || FULL_CROP,
    width: () => canvas.width,
    height: () => canvas.height,
    seq: () => seq,
    bump() { seq++; }
  };
}

let opening = null;
export function openPeopleCamera() {
  if (opening) return opening;
  opening = (async () => {
    const md = typeof navigator !== 'undefined' ? navigator.mediaDevices : null;
    if (!md || !md.getUserMedia) throw new Error('this browser offers no camera here');
    const stream = await md.getUserMedia({
      audio: false,
      video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } }
    });
    const video = document.createElement('video');
    video.muted = true; video.playsInline = true; video.autoplay = true;
    video.srcObject = stream;
    try { await video.play(); } catch (e) { /* autoplay of a muted camera is allowed; play() may still race */ }
    setPeopleSource(videoSource(video));
    return { stream, video };
  })();
  opening.catch(e => { console.warn('[people] the camera did not open', e); opening = null; });
  return opening;
}
