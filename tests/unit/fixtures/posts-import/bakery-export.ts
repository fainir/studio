/** A French bakery's WordPress export (#5966): its front page, another page and one published post. */
const item = (id: number, type: string, title: string, path: string, text: string) => `<item>
<title>${title}</title>
<link>https://pain.example${path}</link>
<description>La description d’un article, jamais celle du site.</description>
<language>de-DE</language>
<content:encoded><![CDATA[<p>${text}</p>]]></content:encoded>
<wp:post_id>${id}</wp:post_id>
<wp:post_date>2024-03-0${id} 10:00:00</wp:post_date>
<wp:post_date_gmt>2024-03-0${id} 09:00:00</wp:post_date_gmt>
<wp:post_name>${path.split('/').at(-2) || 'accueil'}</wp:post_name>
<wp:status>publish</wp:status>
<wp:post_type>${type}</wp:post_type>
</item>`;

/** One page or post of the export, as `items` takes them. */
export const bakeryItem = item;

const ITEMS = [
  item(1, 'page', 'Accueil', '/', 'Bienvenue au fournil.'),
  item(2, 'page', 'Inscriptions', '/inscriptions/', 'Réservez votre atelier.'),
  item(3, 'post', 'Le levain', '/blog/levain/', 'Nourrir son levain.')
].join('\n');

/** The export, its channel's `description` and `language` as XML writes them (null: left out), and its `items`. */
export function bakeryExport({
  description = 'Ateliers de boulangerie artisanale sur le quai du Cap.',
  language = 'fr-FR',
  items = ITEMS
}: { description?: string | null; language?: string | null; items?: string } = {}): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/" xmlns:wp="http://wordpress.org/export/1.2/">
<channel>
<title>Le Pain du Cap</title>
<link>https://pain.example</link>
${description === null ? '' : `<description>${description}</description>`}
${language === null ? '' : `<language>${language}</language>`}
<wp:wxr_version>1.2</wp:wxr_version>
<wp:base_site_url>https://pain.example</wp:base_site_url>
<wp:base_blog_url>https://pain.example</wp:base_blog_url>
${items}
</channel>
</rss>`;
}
