/** Terminal formatting helpers shared by the CLI (no dependencies). */

const useColor = () => process.stdout.isTTY && !process.env.NO_COLOR;

export function style(text, code) {
  return useColor() ? `\u001b[${code}m${text}\u001b[0m` : String(text);
}
export const bold = (t) => style(t, '1');
export const dim = (t) => style(t, '2');
export const cyan = (t) => style(t, '36');

export function formatDate(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? String(iso) : d.toISOString().slice(0, 10);
}

function clip(s, n) {
  s = String(s ?? '').replace(/\s+/g, ' ').trim();
  return s.length > n ? `${s.slice(0, Math.max(1, n - 1))}…` : s;
}

function pad(s, n) {
  s = String(s ?? '');
  return s.length >= n ? s : s + ' '.repeat(n - s.length);
}

/** Render releases as an aligned table sized to the terminal width. */
export function formatReleaseTable(releases, { width = process.stdout.columns || 120 } = {}) {
  if (!releases.length) return 'No releases found.';
  const rows = releases.map(r => ({
    date: formatDate(r.published_at),
    id: String(r.id),
    company: r.company?.name || r.company?.slug || '',
    product: r.product?.name || r.product?.slug || '',
    title: String(r.title || '')
  }));
  const w = {
    date: 10,
    id: Math.max(2, ...rows.map(r => r.id.length)),
    company: Math.min(14, Math.max(3, ...rows.map(r => r.company.length))),
    product: Math.min(18, Math.max(7, ...rows.map(r => r.product.length)))
  };
  const fixed = w.date + w.id + w.company + w.product + 8;
  const titleW = Math.max(20, width - fixed);
  const header = [pad('DATE', w.date), pad('ID', w.id), pad('LAB', w.company), pad('PRODUCT', w.product), 'TITLE'].join('  ');
  const lines = [bold(header)];
  for (const r of rows) {
    lines.push([
      pad(r.date, w.date),
      pad(r.id, w.id),
      pad(clip(r.company, w.company), w.company),
      pad(clip(r.product, w.product), w.product),
      clip(r.title, titleW)
    ].join('  '));
  }
  return lines.join('\n');
}

export function formatReleaseDetail(r) {
  const lines = [];
  lines.push(bold(r.title || `Release ${r.id}`));
  const meta = [
    `ID: ${r.id}`,
    r.company?.name ? `Lab: ${r.company.name}` : null,
    r.product?.name ? `Product: ${r.product.name}` : null,
    r.product?.category ? `Category: ${r.product.category}` : null,
    r.version ? `Version: ${r.version}` : null,
    r.published_at ? `Published: ${r.published_at}` : null
  ].filter(Boolean);
  lines.push(dim(meta.join('  |  ')));
  if (r.summary) lines.push('', r.summary);
  if (r.body_markdown) lines.push('', r.body_markdown.trim());
  lines.push('');
  if (r.url) lines.push(`SinoSignal: ${r.url}`);
  if (r.source_url) lines.push(`Source:     ${r.source_url}`);
  return lines.join('\n');
}

export function formatCompanies(companies) {
  if (!companies.length) return 'No labs found.';
  const wSlug = Math.max(4, ...companies.map(c => c.slug.length));
  const wName = Math.max(4, ...companies.map(c => (c.name || '').length));
  const lines = [bold([pad('SLUG', wSlug), pad('NAME', wName), 'WEBSITE'].join('  '))];
  for (const c of companies) lines.push([pad(c.slug, wSlug), pad(c.name || '', wName), c.website_url || ''].join('  '));
  return lines.join('\n');
}

export function formatProducts(products) {
  if (!products.length) return 'No products found.';
  const wSlug = Math.max(4, ...products.map(p => p.slug.length));
  const wName = Math.max(4, ...products.map(p => (p.name || '').length));
  const wCo = Math.max(3, ...products.map(p => (p.company_slug || '').length));
  const wCat = Math.max(8, ...products.map(p => (p.category || '').length));
  const lines = [bold([pad('SLUG', wSlug), pad('NAME', wName), pad('LAB', wCo), pad('CATEGORY', wCat), pad('RELEASES', 8), 'LATEST'].join('  '))];
  for (const p of products) {
    lines.push([
      pad(p.slug, wSlug),
      pad(p.name || '', wName),
      pad(p.company_slug || '', wCo),
      pad(p.category || '', wCat),
      pad(String(p.release_count ?? ''), 8),
      formatDate(p.latest_release_at)
    ].join('  '));
  }
  return lines.join('\n');
}
