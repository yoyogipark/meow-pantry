// fake-indexeddb uses Node structuredClone. Use a Blob it can clone and supply
// a decoder for jsdom, which has no image decoder. Browser checks use native decoding.
module.exports = function installPhotoRuntime(window) {
  window.Blob = Blob;
  window.HTMLImageElement.prototype.decode = async function () {};
};
