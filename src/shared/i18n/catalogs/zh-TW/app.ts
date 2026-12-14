import type english from '../en/app';
import type { Translation } from '../../types';

/** What the app says about the screen it shows, in Traditional Chinese. */
export default {
  'opening.named': '正在開啟 {name}…',
  'opening.finding': '正在尋找 {name}…',
  'opening.unnamed': '正在開啟專案…',
  'outside.email.title': '要撰寫電子郵件嗎？',
  'outside.email.body': '系統會在你的電子郵件應用程式中開啟一封寄往此地址的新郵件。',
  'outside.email.open': '開啟電子郵件應用程式',
  'outside.phone.title': '要在電話應用程式中開啟此號碼嗎？',
  'outside.phone.body': '你的電話應用程式會開啟，隨時可以撥打此號碼。',
  'outside.phone.open': '開啟電話應用程式',
  'outside.web.title': '要在瀏覽器中開啟此連結嗎？',
  'outside.web.body': '它會在 SiteOrigin Studio 之外的網頁瀏覽器中開啟。',
  'outside.web.open': '在瀏覽器中開啟',
  'outside.cancel': '取消',
  'outside.close': '關閉'
} satisfies Translation<typeof english>;
