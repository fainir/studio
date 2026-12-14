import type english from '../en/app';
import type { Translation } from '../../types';

/** What the app says about the screen it shows, in Arabic. */
export default {
  'opening.named': 'جارٍ فتح {name}…',
  'opening.finding': 'جارٍ البحث عن {name}…',
  'opening.unnamed': 'جارٍ فتح مشروع…',
  'outside.email.title': 'كتابة رسالة بريد إلكتروني؟',
  'outside.email.body': 'تُفتح رسالة جديدة إلى هذا العنوان في تطبيق البريد الإلكتروني لديك.',
  'outside.email.open': 'فتح تطبيق البريد الإلكتروني',
  'outside.phone.title': 'فتح هذا الرقم في تطبيق الهاتف؟',
  'outside.phone.body': 'يُفتح تطبيق الهاتف لديك جاهزًا للاتصال بهذا الرقم.',
  'outside.phone.open': 'فتح تطبيق الهاتف',
  'outside.web.title': 'فتح هذا الرابط في متصفحك؟',
  'outside.web.body': 'يُفتح في متصفح الويب لديك، خارج SiteOrigin Studio.',
  'outside.web.open': 'فتح في المتصفح',
  'outside.cancel': 'إلغاء',
  'outside.close': 'إغلاق'
} satisfies Translation<typeof english>;
