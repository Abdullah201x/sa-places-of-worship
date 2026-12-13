// Build the same primary navigation into every Vite entry, including pages
// that must remain navigable before their data scripts finish loading.
const routes = [
  ['map', 'الخريطة', 'Map'], ['review', 'المراجعة', 'Review'],
  ['qa', 'الجودة', 'QA'], ['changes', 'التغييرات', 'Changes'],
  ['tasks', 'الحملات', 'Tasks'], ['data', 'البيانات', 'Data'], ['community', 'المجتمع', 'Community'],
];
const resources = [
  ['start', 'ابدأ هنا', 'Get started'], ['guides', 'أدلة الرسم', 'Mapping guides'],
  ['tags', 'دليل الوسوم', 'Tag directory'], ['about', 'عن منارة', 'About Manara'],
  ['privacy', 'الخصوصية', 'Privacy'],
];
const bilingual = (ar, en) => `<span data-lang="ar">${ar}</span><span data-lang="en">${en}</span>`;
const brand = `<a href="/" class="topbar-brand"><img src="/icon.svg" alt="" width="34" height="34">
  <span class="brand-title">${bilingual('منارة', 'Manara')}</span></a>`;

function navigation(page) {
  const item = ([key, ar, en]) => {
    const body = bilingual(ar, en);
    const active = page === key ? ' active' : '';
    if (page === 'map' && ['map', 'review', 'qa', 'changes'].includes(key)) {
      return `<button class="topbar-tab${active}" type="button" id="tab-workspace-${key}" data-workspace="${key}">${body}</button>`;
    }
    return `<a class="topbar-tab${active}" href="/${key === 'map' ? '' : key}"${active ? ' aria-current="page"' : ''}>${body}</a>`;
  };
  const more = resources.some(([key]) => key === page) ? ' active' : '';
  return `<div class="topbar-start">${brand}
    <nav class="topbar-tabs">${routes.map(item).join('')}</nav>
    <button class="topbar-tab more-link${more}" popovertarget="resources-menu">${bilingual('المزيد', 'More')} ⌄</button>
    <nav id="resources-menu" popover><div class="small-routes">${routes.slice(4).map(item).join('')}</div>${resources.map(item).join('')}</nav>
  </div>`;
}

export const siteNavigation = {
  name: 'manara-navigation',
  transformIndexHtml: {
    order: 'pre',
    handler(html, ctx) {
      const name = ctx.filename.split(/[\\/]/).pop().replace('.html', '');
      return html.replace('<!-- site-navigation -->', navigation(name === 'index' ? 'map' : name));
    },
  },
};
