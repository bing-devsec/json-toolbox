// 将此导出入口限定为语言类型与按需加载的 workbench 运行时加载器，确保初始仅下发当前激活语言的包体。
export * from './types';
export type { SettingsTxt } from './workbenchZh';
export { getLoadedWorkbenchTxt, loadWorkbenchTxt } from './workbenchRuntime';
