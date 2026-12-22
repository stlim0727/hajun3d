/**
 * geodesy.js — local game-frame adapter over the core WGS84 geo primitives.
 *
 * All ellipsoid math lives in @stlim0727/flightsim-core (loaded via
 * flightsim_core_bundle.js). This module keeps hajun3d's existing conventions:
 * +X right, -Z forward along `origin.headingDeg`, and `{ lat, lon }` results.
 */
(function (root) {
  'use strict';

  const core = root.FlightSimCore || root.Flight3dPhysics;
  if (!core || typeof core.wgs84ToEcef !== 'function' ||
      typeof core.ecefToWgs84 !== 'function' ||
      typeof core.wgs84ToEnu !== 'function' ||
      typeof core.enuToWgs84 !== 'function') {
    throw new Error('geodesy.js requires flightsim_core_bundle.js to load first');
  }

  const D2R = Math.PI / 180;
  const WGS84_A = core.WGS84_A;
  const WGS84_B = core.WGS84_B;

  // Compact 5-degree EGM96 geoid undulation grid (37 lat rows -90..+90 x 72 lon cols -180..+175, Int8 metres).
  // Converts orthometric/MSL elevations to WGS84 ellipsoidal heights (h = H_msl + N) so streamed 3D Tiles align globally.
  const EGM96_STEP_DEG = 5;
  const EGM96_ROWS = 37;
  const EGM96_COLS = 72;
  const EGM96_5DEG_B64 =
    '4uLi4uLi4uLi4uLi4uLi4uLi4uLi4uLi4uLi4uLi4uLi4uLi4uLi4uLi4uLi4uLi4uLi4uLi4uLi4uLi4uLi4uLi4uLi4uLi' +
    '29jZ19bW1dfY2trb3t7e4uPl5uPi5Ofq5+fn5+3v7e7v8PDw8fDw8vLz9fb39vb29vb19PLw7uzq6Obj4N7d3Nzb3Nvc3Nrd' +
    'y8vLy8zLzc7Q0tbX2drb3+Tn6urn6err6+rs7+7v7/Hz9Pb3+fv9/wEDBAIEBQYICAUFBgQB/vjy7eji3tnX08/Ozs3KzM3N' +
    'wsHBwcDBwsrQ1Nba3N3i5efq7e/x9Pr39vb3+fz9/v//BAoLCQsNDxAREBAPEBAPDQ0JCAcGAvv17+fh3NnV0M3JxsbIxsXF' +
    'wsDBwsPEx8nM0dTY293f4ebn6/T2/AQNBQEAAgMCAQICBAkLDg8OERAVFRUVGxsbGhwRERANCAP68+7o4+Db1tTNycjIx8XF' +
    'zM3Nzs/R0tXW19rd4OLk5+ns8fX6AAYPEhMNDg4NDAoJCQkLDhERFBMTFRgaHB4eHBsYFBANBwP/9+/s49/d2dTT0tTU0c7M' +
    '0tPV2Nve4OHi4+Xn6Onp7O/y9fn8AgkRFBQUEBYXGAoVExEPDxEUGBkbHSAiIiEhIR8dGxkRCQP9+PLs5+Th39/h4uHd2NTR' +
    '3t7g4uXn6ers7u7x8/Pz8/X2+v0CAw0MEQ8PEBAVCA8UFhgbGxoYGyAiIycsLCknJSMjIRkTDQcA+vTu6ufn6Onr6unm5eLf' +
    '7+3t7u7u8O/v7vD09vb19vf5/QAFDQsLDAgCAwMGCxAUGRsbGRkZHiEjJiktLS0rJigoIRsUDQb+9/Hs6ejq7O3v7+/y9Pb0' +
    'AwD69/j49PPx8fL09fb29/n8/wMHDREMCQD9/fv+Bw8WGhoYFRYaHCAhIiwuLi0qJCAfGxUPCP/37+nl5eXo7O/x9Pf5/QgG' +
    'FQ0GAwH++fb08/P08/T29/n9/wEHChcPDgX9+vn+Bg4VGBcUERQZHB0iISEmKygjHRoXEg0G/vTr5N/e3uHl6/H+/gIFDBMN' +
    'HBkRCgUA/Pj29fX19PX2+Pr8/gEHDR4UEQ0A+vn9BwwRExESEhQYGSAaGh0aIR8eFhUPCgT68ejg2Nnd3d/k9QEKFA8TGiAm' +
    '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';
  let egm96Grid = null;

  function decodeEgm96Grid() {
    if (egm96Grid) return egm96Grid;
    let bytes;
    if (typeof atob === 'function') {
      const bin = atob(EGM96_5DEG_B64);
      bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    } else if (typeof Buffer !== 'undefined') {
      const buf = Buffer.from(EGM96_5DEG_B64, 'base64');
      bytes = new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
    } else {
      return null;
    }
    egm96Grid = new Int8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    return egm96Grid;
  }

  /** EGM96 geoid undulation N in metres (WGS84 ellipsoid height minus MSL). */
  function geoidUndulation(latitude, longitude) {
    const lat = finite(latitude, 'latitude');
    const lon = finite(longitude, 'longitude');
    const grid = decodeEgm96Grid();
    if (!grid || grid.length < EGM96_ROWS * EGM96_COLS) return 0;
    const clat = Math.max(-90, Math.min(90, lat));
    const clon = ((((lon + 180) % 360) + 360) % 360) - 180;
    const fr = (clat + 90) / EGM96_STEP_DEG;
    const fc = (clon + 180) / EGM96_STEP_DEG;
    const r0 = Math.min(EGM96_ROWS - 2, Math.max(0, Math.floor(fr)));
    const r1 = r0 + 1;
    const cFloor = Math.floor(fc);
    const c0 = ((cFloor % EGM96_COLS) + EGM96_COLS) % EGM96_COLS;
    const c1 = (c0 + 1) % EGM96_COLS;
    const wr = fr - r0;
    const wc = fc - cFloor;
    const v00 = grid[r0 * EGM96_COLS + c0];
    const v10 = grid[r0 * EGM96_COLS + c1];
    const v01 = grid[r1 * EGM96_COLS + c0];
    const v11 = grid[r1 * EGM96_COLS + c1];
    return (v00 * (1 - wc) + v10 * wc) * (1 - wr) + (v01 * (1 - wc) + v11 * wc) * wr;
  }

  /** Convert orthometric/MSL elevation (metres) to WGS84 ellipsoidal height (metres). */
  function mslToEllipsoid(latitude, longitude, mslM = 0) {
    return finite(mslM, 'mslM') + geoidUndulation(latitude, longitude);
  }

  /** Convert WGS84 ellipsoidal height (metres) to orthometric/MSL elevation (metres). */
  function ellipsoidToMsl(latitude, longitude, ellipsoidM = 0) {
    return finite(ellipsoidM, 'ellipsoidM') - geoidUndulation(latitude, longitude);
  }

  function finite(value, name) {
    if (!Number.isFinite(value)) throw new TypeError(`${name} must be a finite number`);
    return value;
  }

  function originOf(origin) {
    if (!origin) throw new TypeError('origin is required');
    return {
      lat: finite(origin.lat, 'origin.lat'),
      lon: finite(origin.lon, 'origin.lon'),
      height: finite(origin.height || 0, 'origin.height'),
      headingDeg: finite(origin.headingDeg || 0, 'origin.headingDeg'),
    };
  }

  /** Geodetic degrees -> ECEF metres (core WGS84 ellipsoid). */
  function wgs84ToEcef(latitude, longitude, height = 0) {
    return core.wgs84ToEcef(latitude, longitude, height);
  }

  /** ECEF metres -> geodetic degrees in the legacy { lat, lon } shape. */
  function ecefToWgs84(x, y, z) {
    const point = core.ecefToWgs84(x, y, z);
    return { lat: point.latitude, lon: point.longitude };
  }

  /** Geodetic point -> local ENU metres relative to origin. */
  function wgs84ToEnu(latitude, longitude, origin, height = 0) {
    return core.wgs84ToEnu(latitude, longitude, originOf(origin), height);
  }

  /** Local ENU metres -> geodetic degrees in the legacy { lat, lon } shape. */
  function enuToWgs84(east, north, up, origin) {
    const point = core.enuToWgs84(east, north, up, originOf(origin));
    return { lat: point.latitude, lon: point.longitude };
  }

  /** Geodetic point -> game-frame {x, z} metres around origin. */
  function wgs84ToGame(latitude, longitude, origin, height = 0) {
    const o = originOf(origin);
    const enu = core.wgs84ToEnu(latitude, longitude, o, height);
    const r = o.headingDeg * D2R;
    const cos = Math.cos(r);
    const sin = Math.sin(r);
    return {
      x: enu.east * cos - enu.north * sin,
      z: -(enu.east * sin + enu.north * cos),
    };
  }

  /** Game-frame {x, z} metres -> geodetic degrees around origin. */
  function gameToWgs84(x, z, origin) {
    const o = originOf(origin);
    const gx = finite(x, 'x');
    const gz = finite(z, 'z');
    const r = o.headingDeg * D2R;
    const cos = Math.cos(r);
    const sin = Math.sin(r);
    const east = gx * cos - gz * sin;
    const north = -gx * sin - gz * cos;
    return enuToWgs84(east, north, 0, o);
  }

  const api = {
    WGS84_A,
    WGS84_B,
    geoidUndulation,
    mslToEllipsoid,
    ellipsoidToMsl,
    wgs84ToEcef,
    ecefToWgs84,
    wgs84ToEnu,
    enuToWgs84,
    wgs84ToGame,
    gameToWgs84,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.Geodesy = api;
})(typeof window !== 'undefined' ? window : globalThis);
