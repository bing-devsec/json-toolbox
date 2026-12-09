import type { ThemeDefinition } from '../contract';

import { getDefaultVariables } from './tokens';

/** Preserve the original layout and editor palette, with readable action colors. */
const defaultTheme: ThemeDefinition = {
    id: 'default',
    zh: '经典默认',
    en: 'Classic Default',
    descriptionZh: '清爽蓝色工具栏，分区清晰，日常使用顺手。',
    descriptionEn: 'Crisp blue toolbar and clear zones for everyday editing.',
    getVariables: getDefaultVariables,
};

export default defaultTheme;
