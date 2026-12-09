---
title: Gridded fields
description: Kazarr data, color scales, units and value transformation
outline: [2, 3]
---

# Gridded fields

Kazarr serves N-dimensional gridded data (Zarr, GRIB…). The engine reads it through `kazarr://` urls, either as features (`vector` layers) or as colored surfaces (`field` layers).

```js
await engine.addLayer({
  id: 'temperature',
  type: 'field',
  rendering: 'tiled-mesh',                  // 'mesh' (default), 'tiled-mesh' or 'raster'
  source: { url: 'kazarr://kazarr.kalisio.com/datasets/<dataset>', options: { variable: 'temperature', level: 1000 } },
  style: [{ type: 'color-relief', paint: {
    'color-relief-color': ['interpolate', ['linear'], ['elevation'], 255, '#2166ac', 313, '#b2182b']
  } }],
  time: {}
})
```

## Color scale

`color-relief-color` is an expression of `['elevation']`, the field value. It is sampled into a 64-color ramp. Every tile is colored over **one domain**, so that a value always has the same color. The domain comes from, in order:

1. the stops of `color-relief-color` (a top-level `interpolate` or `step`);
2. the range the dataset declares (`valid_min`/`valid_max`, `valid_range`, `actual_range`);
3. the values received so far for the current time, extended as tiles arrive (raster tiles are recolored without new requests). A time change starts a new range.

GRIB datasets rarely declare a range: write the stops in the style for a stable scale.

To keep a color ramp but follow the data, give the style layer `metadata: { domain: 'relative' }` (the default is `'absolute'`). The stops are then positions in [0, 1]: 0 is the minimum of the values received, 1 their maximum (rule 3 above, the declared range is ignored). The range starts over on each time or level change.

```js
style: [{
  type: 'color-relief',
  metadata: { domain: 'relative' },
  paint: { 'color-relief-color': ['interpolate', ['linear'], ['elevation'], 0, '#2166ac', 0.5, '#f7f7f7', 1, '#b2182b'] }
}]
```

`applyStyle()` recolors a displayed field without requesting its data again. Its legend is a `gradient` section (`colors`, `domain`, `domainSource`, `description`, `units`).

## Dataset metadata

The engine reads the Kazarr metadata to give a field its missing value (transparent, left out of the scale), its extent (`flyToLayer()`), its time extent (`getTimeBounds()`) and the name and units of its legend. `getVariables()`, `getCoordinates()` and `getCoordinate()` expose it to the application.

## Units and value transformation

Datasets write units in many ways (`m s**-1`, `kg m**-2`, `Degree true`). The engine reads them into a code and a display symbol (`m/s`, `kg/m²`, `°`), used by legends (`units`, `unitsCode`) and probes. `normalizeUnit(unit)` does the same for the application.

The engine converts nothing on its own. To convert values (with the application's unit library), give `transformValues`:

```js
new MapEngine(container, {
  transformValues: ({ layerId, definition, variable, units }) => {
    if (units?.code === 'K') return { transform: (value) => value - 273.15, units: '°C' }
  }
})
```

It is called once per layer and variable (or GeoJSON property) and returns a function, `{ transform, units }`, or nothing. `units` is `null` when the dataset declares none (plain GeoJSON). The transformation applies to everything the layer shows: rendering, color scale, legend, probes, and the numeric GeoJSON properties used by style expressions. So **style stops are written in the transformed unit**. Missing values are never transformed.
