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
  'unavailable.text': '无法读取 SiteOrigin Studio 附带的文章。如果问题持续出现，请重新安装 SiteOrigin Studio。',
  'action.import.wordpress': '打开 WordPress 导入',
  'action.welcome.wordpress': '显示 WordPress 导入指南',
  'action.history.versions': '打开已保存的版本',
  'blocked.host': '此操作需在打开项目的电脑上进行，而不是在实时会话中。',
  'blocked.readOnly': '此项目以只读方式打开，因此无法在此执行此操作。',
  'blocked.viewAs': '以其他角色查看编辑器时无法执行。请先返回你自己的编辑器。',
  'blocked.busy': '另一个导入仍在读取中。请等待其完成，或在状态栏中取消，然后重试。',
  'blocked.unsaved': '你正在编写的条目有尚未保存的更改。请查看旁边的提示，然后重试。',
  'blocked.dialog': '请先关闭另一个对话框，然后重试。'
} satisfies Translation<typeof english>;
