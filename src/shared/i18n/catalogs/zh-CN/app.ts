import type english from '../en/app';
import type { Translation } from '../../types';

/** What the app says about the screen it shows, in Simplified Chinese. */
export default {
  'opening.named': '正在打开 {name}…',
  'opening.finding': '正在查找 {name}…',
  'opening.unnamed': '正在打开项目…',
  'outside.email.title': '要写电子邮件吗？',
  'outside.email.body': '系统会在你的电子邮件应用中打开一封发往此地址的新邮件。',
  'outside.email.open': '打开电子邮件应用',
  'outside.phone.title': '要在电话应用中打开此号码吗？',
  'outside.phone.body': '你的电话应用会打开，随时可以拨打此号码。',
  'outside.phone.open': '打开电话应用',
  'outside.web.title': '要在浏览器中打开此链接吗？',
  'outside.web.body': '它会在 SiteOrigin Studio 之外的网页浏览器中打开。',
  'outside.web.open': '在浏览器中打开',
  'outside.cancel': '取消',
  'outside.close': '关闭'
} satisfies Translation<typeof english>;
