/**
 * Minimal RSS 2.0 parser for the public SinoSignal feeds
 * (/rss/latest.xml, /rss/company/:slug.xml, /rss/product/:slug.xml).
 * Feed items carry: title ("Product: Headline"), link (/releases/:id),
 * pubDate, description (English summary).
 */

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

export function decodeXml(s) {
  return String(s ?? '').replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] === '#') {
      const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : m;
    }
    return Object.prototype.hasOwnProperty.call(ENTITIES, e) ? ENTITIES[e] : m;
  });
}

function tagText(block, tag) {
  const re = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, 'i');
  const m = re.exec(block);
  if (!m) return null;
  let v = m[1].trim();
  const cdata = /^<!\[CDATA\[([\s\S]*?)\]\]>$/.exec(v);
  if (cdata) return cdata[1].trim();
  return decodeXml(v);
}

/**
 * @param {string} xml
 * @returns {{ id: number, title: string, productName: string | null, url: string, published_at: string | null, summary: string | null }[]}
 */
export function parseRss(xml) {
  const items = [];
  const re = /<item(?:\s[^>]*)?>([\s\S]*?)<\/item>/gi;
  let m;
  while ((m = re.exec(xml))) {
    const block = m[1];
    const link = tagText(block, 'link') || tagText(block, 'guid') || '';
    const idMatch = /\/releases\/(\d+)/.exec(link);
    if (!idMatch) continue;
    const rawTitle = tagText(block, 'title') || '';
    const sep = rawTitle.indexOf(': ');
    const productName = sep > 0 ? rawTitle.slice(0, sep) : null;
    const title = sep > 0 ? rawTitle.slice(sep + 2) : rawTitle;
    const pub = tagText(block, 'pubDate');
    const d = pub ? new Date(pub) : null;
    items.push({
      id: Number(idMatch[1]),
      title,
      productName,
      url: link,
      published_at: d && !Number.isNaN(d.getTime()) ? d.toISOString().replace(/\.000Z$/, 'Z') : null,
      summary: tagText(block, 'description')
    });
  }
  return items;
}
