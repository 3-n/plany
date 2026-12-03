// Leaflet layer that shows an image warped by an arbitrary image->world transform.
// The four image corners are projected to layer pixels and the element gets the exact
// CSS homography through them, so similarity, affine and projective fits all render.
// The source is either an image URL or a ready <canvas> (used for processed images).
//
// The element is laid out at the source's own pixel size, not the plan's nominal size:
// a 1024 px rendition of an 8192 px plan is a 1024 px element. iOS Safari budgets GPU
// memory by element size, so an oversized element gets the tab killed.

import { homography4, cssMatrix3d } from './geo.js';

const L = window.L;

export const WarpedImage = L.Layer.extend({
  options: {
    pane: 'tilePane', // same stacking context as the basemap, so mix-blend-mode can blend with it
    opacity: 1,
    blend: 'normal',
    filter: '',
    mask: null,
    zIndex: 100,
  },

  initialize(source, width, height, imageToLngLat, options) {
    L.setOptions(this, options);
    this._source = source;
    this._w = width; // nominal size: the pixel space of the transform and the mask
    this._h = height;
    this._ew = width; // element size: the pixels actually loaded
    this._eh = height;
    this.setTransform(imageToLngLat, false);
  },

  onAdd() {
    if (!this._el) this._initElement();
    if (typeof this._source === 'string' && !this._el.getAttribute('src')) this._el.src = this._source;
    this.getPane().appendChild(this._el);
    this._reset();
  },

  onRemove() {
    L.DomUtil.remove(this._el);
  },

  getEvents() {
    const events = { zoom: this._reset, viewreset: this._reset };
    if (this._zoomAnimated) events.zoomanim = this._animateZoom;
    return events;
  },

  getBounds() {
    return L.latLngBounds(this._latlngs);
  },

  setTransform(imageToLngLat, redraw = true) {
    const corners = [[0, 0], [this._w, 0], [this._w, this._h], [0, this._h]];
    this._latlngs = corners.map((c) => {
      const [lng, lat] = imageToLngLat(c);
      return L.latLng(lat, lng);
    });
    if (redraw && this._map) this._reset();
    return this;
  },

  setSource(source) {
    if (source === this._source) return this;
    const swapUrl = typeof source === 'string' && typeof this._source === 'string';
    this._source = source;
    if (!this._el) return this;
    if (swapUrl) { // same <img>: the old picture stays up until the new one has loaded
      if (this._map) this._el.src = source;
      else this._el.removeAttribute('src');
      return this;
    }
    const old = this._el;
    this._initElement();
    if (old.parentNode) {
      old.replaceWith(this._el);
      if (this._map) this._reset();
    }
    return this;
  },

  // Frees the decoded pixels while the layer is off the map. An image comes back by
  // itself when the layer is added again; a canvas needs a new setSource().
  unload() {
    const el = this._el;
    if (!el) return this;
    if (el.tagName === 'IMG') el.removeAttribute('src');
    else el.width = el.height = 0;
    return this;
  },

  setOpacity(opacity) {
    this.options.opacity = opacity;
    if (this._el) this._el.style.opacity = opacity;
    return this;
  },

  setBlend(blend) {
    this.options.blend = blend;
    if (this._el) this._el.style.mixBlendMode = blend;
    return this;
  },

  setFilter(filter) {
    this.options.filter = filter;
    if (this._el) this._el.style.filter = filter || '';
    return this;
  },

  setMask(mask) {
    this.options.mask = mask;
    if (this._el) {
      const sx = this._ew / this._w, sy = this._eh / this._h;
      const clip = mask && mask.length >= 3 ? `polygon(${mask.map(([u, v]) => `${u * sx}px ${v * sy}px`).join(',')})` : '';
      this._el.style.clipPath = clip;
      this._el.style.webkitClipPath = clip;
    }
    return this;
  },

  setZIndex(z) {
    this.options.zIndex = z;
    if (this._el) this._el.style.zIndex = z;
    return this;
  },

  _initElement() {
    const src = this._source;
    let el;
    if (typeof src === 'string') {
      el = document.createElement('img');
      el.alt = '';
      el.decoding = 'async';
      el.draggable = false;
      el.onload = () => {
        this._setElementSize(el.naturalWidth, el.naturalHeight);
        this.fire('load');
      };
      if (this._map) el.src = src; // otherwise onAdd loads it
    } else {
      el = src;
    }
    this._el = el;
    if (el.tagName === 'CANVAS' && el.width && el.height) { this._ew = el.width; this._eh = el.height; }
    el.classList.add('warped-image');
    if (this._zoomAnimated) el.classList.add('leaflet-zoom-animated');
    Object.assign(el.style, {
      position: 'absolute', left: '0', top: '0', width: `${this._ew}px`, height: `${this._eh}px`,
      transformOrigin: '0 0', pointerEvents: 'none', userSelect: 'none',
    });
    this.setOpacity(this.options.opacity);
    this.setBlend(this.options.blend);
    this.setFilter(this.options.filter);
    this.setMask(this.options.mask);
    this.setZIndex(this.options.zIndex);
  },

  _setElementSize(w, h) {
    if (!w || !h || (w === this._ew && h === this._eh)) return;
    this._ew = w;
    this._eh = h;
    this._el.style.width = `${w}px`;
    this._el.style.height = `${h}px`;
    this.setMask(this.options.mask);
    if (this._map) this._reset();
  },

  _apply(points) {
    const src = [[0, 0], [this._ew, 0], [this._ew, this._eh], [0, this._eh]];
    const H = homography4(src, points.map((p) => [p.x, p.y]));
    if (H) this._el.style.transform = cssMatrix3d(H);
  },

  _reset() {
    this._apply(this._latlngs.map((ll) => this._map.latLngToLayerPoint(ll)));
  },

  _animateZoom(e) {
    this._apply(this._latlngs.map((ll) => this._map._latLngToNewLayerPoint(ll, e.zoom, e.center)));
  },
});
