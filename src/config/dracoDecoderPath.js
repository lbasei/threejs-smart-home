/**
 * Draco 解码器基路径（与 GLTF/DRACOLoader 的 setDecoderPath 一致）。
 * 默认用 Google 托管的 1.5.7，与 three 的 DRACOLoader 期望的 `draco_wasm_wrapper.js` + `draco_decoder.wasm` 匹配。
 * 内网/离线：将 `node_modules/three/examples/jsm/libs/draco/gltf/` 拷到 `public/threeFile/gltf/`，
 * 或执行 `npm run copy:draco`，再把此处改为 `"/threeFile/gltf/"`（注意前导斜杠）。
 */
const ASSET_BASE = process.env.BASE_URL || './';
export const DRACO_DECODER_URL = `${ASSET_BASE}threeFile/gltf/`;
