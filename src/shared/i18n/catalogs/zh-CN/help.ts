import type english from '../en/help';
import type { Translation } from '../../types';

/** Studio Help’s own words, in Simplified Chinese. */
export default {
  title: 'Studio 帮助',
  topics: '主题',
  back: '返回',
  allTopics: '所有主题',
  close: '关闭',
  loading: '正在打开帮助…',
  retry: '重试',
  'english.all': '此主题尚未翻译，因此以英文显示。',
  'english.some': '此主题的部分内容尚未翻译，因此这些部分以英文显示。',
  'missing.title': '帮助中没有此页面',
  'missing.text': '它可能已被移动或移除。请改为在主题列表中查找。',
  'unavailable.title': '无法打开帮助',
  'unavailable.text': '无法读取 SiteOrigin Studio 附带的文章。如果问题持续出现，请重新安装 SiteOrigin Studio。'
} satisfies Translation<typeof english>;
