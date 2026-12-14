import type english from '../en/help';
import type { Translation } from '../../types';

/** Studio Help’s own words, in Traditional Chinese. */
export default {
  title: 'Studio 輔助說明',
  topics: '主題',
  back: '返回',
  allTopics: '所有主題',
  close: '關閉',
  loading: '正在開啟輔助說明…',
  retry: '再試一次',
  'english.all': '此主題尚未翻譯，因此以英文顯示。',
  'english.some': '此主題的部分內容尚未翻譯，因此這些部分以英文顯示。',
  'missing.title': '輔助說明中沒有此頁面',
  'missing.text': '它可能已移動或移除。請改為在主題清單中尋找。',
  'unavailable.title': '無法開啟輔助說明',
  'unavailable.text': '無法讀取 SiteOrigin Studio 隨附的文章。如果問題持續發生，請重新安裝 SiteOrigin Studio。'
} satisfies Translation<typeof english>;
