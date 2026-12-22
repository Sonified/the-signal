// The show's media on this machine's disk (Cache Storage): see
// core/media-cache.js, where it lives now so a page that is not the app can
// open the same cache. Re-exported here for the app's loaders, which have
// always imported it from js/.
export { MEDIA_CACHE, mediaCache, absUrl, mediaFetch } from '../core/media-cache.js';
