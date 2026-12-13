// 保持此桶文件仅导出工作台与共享类型，确保懒加载对话框留在各自的独立 chunk 中。
export { getLoadedWorkbenchTxt, loadWorkbenchTxt } from './workbenchRuntime';
export * from './types';
export type { SettingsTxt } from './workbenchZh';
