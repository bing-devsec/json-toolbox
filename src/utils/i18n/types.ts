export type JsonToolLocale = 'zh' | 'en';

export const resolveJsonToolLocale = (locale?: string): JsonToolLocale => (locale === 'en' ? 'en' : 'zh');
