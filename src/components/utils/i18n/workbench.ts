// 兼容聚合导出：供测试或双语校验一次性访问全部文案。
// 生产运行时请改用 ./index（workbenchRuntime），避免首屏把中英文两份词典一起打入包内。
import type { JsonToolLocale } from './types';
import { SETTINGS_TXT_EN } from './workbenchEn';
import { SETTINGS_TXT_ZH, type SettingsTxt } from './workbenchZh';

export { SETTINGS_TXT_EN, SETTINGS_TXT_ZH, type SettingsTxt };

export const getSettingsTxt = (locale?: JsonToolLocale): SettingsTxt => (locale === 'en' ? SETTINGS_TXT_EN : SETTINGS_TXT_ZH);
