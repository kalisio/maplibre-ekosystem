// Styles proposed by the "change style" menu: MapLibre style layers (see the
// `style` of a layer definition). Applied to a filter, they are merged over the
// layer style by layer type.
const points = ['==', ['geometry-type'], 'Point']
const lines = ['==', ['geometry-type'], 'LineString']
const polygons = ['==', ['geometry-type'], 'Polygon']

// Images made from `@kalisio/common-graphics` shapes, named by the styles
// (`icon-image`): added by the engine when a style needs them (see the
// `resolveImage` option of the engine in main.js)
export const shapes = {
  'shape-pin': {
    shape: 'marker-pin',
    color: '#456be9',
    size: [28, 36],
    stroke: { color: 'white', width: 2 },
    icon: { classes: 'las la-map-marker', color: 'white', size: 14 }
  }
}

export const styles = [
  {
    name: 'Style 1',
    style: [
      { type: 'fill', filter: polygons, paint: { 'fill-color': '#A65CCC', 'fill-opacity': 0.7 } },
      { type: 'line', filter: polygons, paint: { 'line-color': '#d7a2f1', 'line-width': 6 } },
      { type: 'line', filter: lines, paint: { 'line-color': '#f05f40', 'line-width': 2 } },
      // Icon classes (see the GeoJSON layer)
      { type: 'symbol', filter: points, layout: { 'icon-image': 'las la-kiwi-bird', 'icon-size': 1 }, paint: { 'icon-color': '#A65CCC' } }
    ]
  },
  {
    name: 'Style 2',
    style: [
      { type: 'fill', filter: polygons, paint: { 'fill-color': '#456be9', 'fill-opacity': 0.7 } },
      { type: 'line', filter: polygons, paint: { 'line-color': '#28a8f1', 'line-width': 2, 'line-opacity': 0.5 } },
      { type: 'line', filter: lines, paint: { 'line-color': '#39e46c', 'line-width': 2 } },
      {
        type: 'circle',
        filter: points,
        paint: {
          'circle-color': 'yellow',
          'circle-opacity': 0.8,
          'circle-radius': 30,
          'circle-stroke-color': '#da8b16',
          'circle-stroke-width': 6,
          'circle-stroke-opacity': 0.5
        }
      }
    ]
  },
  {
    name: 'Style 3 (shape)',
    style: [
      { type: 'fill', filter: polygons, paint: { 'fill-color': '#456be9', 'fill-opacity': 0.3 } },
      { type: 'line', filter: polygons, paint: { 'line-color': '#456be9', 'line-width': 2 } },
      { type: 'line', filter: lines, paint: { 'line-color': '#456be9', 'line-width': 3 } },
      // A common-graphics shape, with its icon
      { type: 'symbol', filter: points, layout: { 'icon-image': 'shape-pin', 'icon-anchor': 'bottom', 'icon-allow-overlap': true } }
    ]
  }
]
