# maplibre-engine-martin

Vector tiles (MVT) served by [Martin](https://maplibre.org/martin/), drawn by `@kalisio/maplibre-engine` as `vector-tiles` layers:

| Layer | Martin source | Stored as | Zoom |
|---|---|---|---|
| Communes | `communes-fr` | GeoParquet on S3 | 5 – 14 |
| Population (200 m grid) | `population-metropole` | GeoParquet on S3 | 9 – 14 |
| BD TOPAGE topographic watersheds | `bdtopage-topographic-watersheds` | PMTiles on S3 | 0 – 14 |
| BD TOPAGE hydrographic basins | `bdtopage-hydrographic-basins` | PMTiles on S3 | 0 – 14 |

## Running the example

Two environment variables must be defined:

- `VITE_MARTIN_URL`: base url of the Martin server;
- `VITE_MARTIN_TOKEN`: its JWT.

For instance, in the shell that starts the example:

```shell
export VITE_MARTIN_URL=<url>
export VITE_MARTIN_TOKEN=<token>
pnpm dev
```

## License

Licensed under the [MIT license](LICENSE.md).
