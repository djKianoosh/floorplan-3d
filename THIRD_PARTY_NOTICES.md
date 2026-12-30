# Third-Party Notices

Plinth's application source code is licensed under the MIT License (see [LICENSE](LICENSE)).

## Optional Client-Side DWG Parser (`@mlightcad/libredwg-web`)

When a user opens a binary AutoCAD `.dwg` topography file in the browser, Plinth lazily loads [`@mlightcad/libredwg-web`](https://github.com/mlightcad/libredwg-web), a WebAssembly build of [GNU LibreDWG](https://www.gnu.org/software/libredwg/), licensed under the **GNU General Public License v3.0 (GPL-3.0)**.

- The WASM binary (`dist/assets/libredwg-web-*.wasm`) is emitted automatically as a separate lazy Vite asset and is **not** downloaded or executed unless a user explicitly imports a `.dwg` file.
- All `.dwg` parsing runs 100% locally inside the user's browser; survey files are never uploaded to any server.
- Plain ASCII `.dxf` parsing and all Playground Terrain generation are implemented directly in MIT-licensed TypeScript with zero copyleft dependencies.
