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
  'unavailable.text': '無法讀取 SiteOrigin Studio 隨附的文章。如果問題持續發生，請重新安裝 SiteOrigin Studio。',
  'action.import.wordpress': '開啟 WordPress 匯入',
  'action.welcome.wordpress': '顯示 WordPress 匯入指南',
  'action.history.versions': '開啟已儲存的版本',
  'blocked.host': '此操作需在開啟專案的電腦上進行，而非在即時工作階段中。',
  'blocked.readOnly': '此專案以唯讀方式開啟，因此無法在此執行此操作。',
  'blocked.viewAs': '以其他角色檢視編輯器時無法執行。請先返回你自己的編輯器。',
  'blocked.busy': '另一個匯入仍在讀取中。請等待其完成，或從狀態列取消，然後再試一次。',
  'blocked.unsaved': '你正在撰寫的項目有尚未儲存的變更。請查看旁邊的提示，然後再試一次。',
  'blocked.dialog': '請先關閉另一個對話方塊，然後再試一次。'
} satisfies Translation<typeof english>;
