/**
 * CAD 户型图统一解析入口
 * 支持 DXF、DWG 和图片格式（JPG/PNG/BMP），输出统一的 floorPlan 结构
 */
import { parseDxfFile } from '@/utils/dxfParser';
import { parseDwgFile } from '@/utils/dwgParser';
import { analyzeFloorPlanImage } from '@/utils/imageAnalyzer';

const IMAGE_EXTS = ['.jpg', '.jpeg', '.png', '.bmp', '.webp'];

/**
 * 根据文件扩展名判断类型
 * @param {File} file
 * @returns {'dxf'|'dwg'|'image'|null}
 */
function getFileType(file) {
  const name = (file.name || '').toLowerCase();
  if (name.endsWith('.dxf')) return 'dxf';
  if (name.endsWith('.dwg')) return 'dwg';
  if (IMAGE_EXTS.some(ext => name.endsWith(ext))) return 'image';
  return null;
}

/**
 * 统一解析 DXF / DWG / 图片文件为户型图数据
 * @param {File} file - 户型图文件
 * @param {Object} options - 可选配置
 * @param {Function} options.onProgress - 进度回调 (stage, percent)
 * @returns {Promise<Object>} { walls, bounds, scale, layers, rooms?, doors?, windows?, sourceType }
 */
export async function parseCadFile(file, options = {}) {
  const type = getFileType(file);
  if (type === 'dxf') {
    const plan = await parseDxfFile(file);
    plan.sourceType = 'cad';
    return plan;
  }
  if (type === 'dwg') {
    const plan = await parseDwgFile(file);
    plan.sourceType = 'cad';
    return plan;
  }
  if (type === 'image') {
    return analyzeFloorPlanImage(file, options.onProgress);
  }
  throw new Error('不支持的文件格式，请上传 .dxf / .dwg / .jpg / .png 文件');
}

export { parseDxfFile } from '@/utils/dxfParser';
export { parseDwgFile } from '@/utils/dwgParser';
export { analyzeFloorPlanImage } from '@/utils/imageAnalyzer';
