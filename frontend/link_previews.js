// Adds the tags WhatsApp, X and others read to show a card for a shared link.
// They come from each page's own <title>, description and canonical link, so there
// is nothing to keep in sync. backend/app/templates/base_seo.html has its own copy
// for the region and place pages.
const IMAGE = 'https://manara.saudiosm.org/social-card.png'; // drawn by social-card.html
const ALT = 'منارة: خارطة أماكن العبادة في السعودية';

export function previewTags(html) {
  const title = html.match(/<title>([^<]+)<\/title>/)?.[1].trim();
  const description = html.match(/<meta name="description" content="([^"]+)"/)?.[1];
  const url = html.match(/<link rel="canonical" href="([^"]+)"/)?.[1];
  if (!title || !description || !url) return ''; // not a page to share (mapgl.html)
  return Object.entries({
    'og:type': 'website',
    'og:site_name': 'منارة | Manara',
    'og:locale': 'ar_SA',
    'og:title': title.replace(/"/g, '&quot;'),
    'og:description': description,
    'og:url': url,
    'og:image': IMAGE,
    'og:image:width': '1200',
    'og:image:height': '630',
    'og:image:alt': ALT,
  }).map(([property, content]) => `  <meta property="${property}" content="${content}">\n`).join('') +
    '  <meta name="twitter:card" content="summary_large_image">\n';
}

export const linkPreviews = {
  name: 'manara-link-previews',
  transformIndexHtml: { order: 'pre', handler: html => html.replace('</head>', () => `${previewTags(html)}</head>`) },
};
